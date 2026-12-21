-- One coalescing queue slot per Item. Discovery and enqueue commit together.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table private.plaid_items
  add column transactions_cursor text,
  add column transactions_initialized boolean not null default false,
  add column last_transactions_sync_at timestamptz,
  add column last_webhook_at timestamptz,
  add column last_error_code text,
  add column registered_webhook text,
  add column sync_requested text check (sync_requested in ('initial','webhook','manual','retry')),
  add column sync_after timestamptz not null default now(),
  add column sync_failures integer not null default 0;

create table private.sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  item_id uuid not null,
  foreign key (user_id, item_id) references private.plaid_items (user_id, id) on delete cascade,
  reason text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  lease_until timestamptz not null,
  dispatch_token uuid unique default gen_random_uuid(),
  status text not null check (status in ('queued','running','succeeded','failed')),
  pages integer not null default 0,
  added integer not null default 0,
  modified integer not null default 0,
  removed integer not null default 0,
  error_code text
);
create unique index one_active_transaction_sync on private.sync_runs (item_id)
  where finished_at is null;
revoke all on private.sync_runs from public, anon, authenticated, service_role;

create function private.enqueue_discovered_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.sync_requested := 'initial';
  return new;
end;
$$;
create trigger enqueue_discovered_item before update of discovered_at on private.plaid_items
for each row when (old.discovered_at is null and new.discovered_at is not null)
execute function private.enqueue_discovered_item();

-- A local administrator can also retry or register a changed webhook without relinking.
create function private.queue_sandbox_sync(p_item_id uuid default null)
returns void language sql set search_path = '' as $$
  update private.plaid_items set sync_requested = 'manual', sync_after = now(), sync_failures = 0
  where discovered_at is not null and (p_item_id is null or id = p_item_id);
$$;
update private.plaid_items set sync_requested = 'initial' where discovered_at is not null;

create function public.queue_plaid_webhook(p_plaid_item_id text)
returns void language sql security definer set search_path = '' as $$
  update private.plaid_items set last_webhook_at = now(),
    sync_requested = coalesce(sync_requested, 'webhook'),
    sync_after = case when sync_requested is null then now() else sync_after end
  where plaid_item_id = p_plaid_item_id and discovered_at is not null;
$$;

-- Called under the scheduler's role. No bank data, Item IDs or service keys travel
-- through pg_net. The random dispatch credential works once for this run only.
create function private.dispatch_transaction_sync(p_worker_url text)
returns void language plpgsql set search_path = '' as $$
declare
  item private.plaid_items%rowtype;
  ticket uuid;
begin
  for item in
    select i.* from private.plaid_items i
    left join private.sync_runs r on r.item_id = i.id and r.finished_at is null
    where i.discovered_at is not null and (
      (r.id is null and i.sync_requested is not null and i.sync_after <= now())
      or r.lease_until <= now()
    ) order by i.sync_after limit 8 for update of i skip locked
  loop
    update private.sync_runs set finished_at = now(), status = 'failed',
      error_code = 'lease_expired', dispatch_token = null
      where item_id = item.id and finished_at is null and lease_until <= now();
    if found then
      update private.plaid_items set sync_requested = coalesce(sync_requested, 'retry'),
        last_error_code = 'lease_expired', sync_failures = sync_failures + 1,
        sync_after = now() + interval '1 minute' * (1 << least(sync_failures, 6))
        where id = item.id;
      continue;
    end if;

    insert into private.sync_runs(user_id, item_id, reason, status, lease_until)
      values(item.user_id, item.id, item.sync_requested, 'queued', now() + interval '90 seconds')
      returning dispatch_token into ticket;
    update private.plaid_items set sync_requested = null where id = item.id;
    perform net.http_post(url := p_worker_url, body := jsonb_build_object('ticket', ticket),
      timeout_milliseconds := 120000);
  end loop;
end;
$$;

-- This only drains explicitly queued work. It never polls healthy Items.
select cron.schedule('sandbox-transaction-worker', '* * * * *',
  $$select private.dispatch_transaction_sync('http://kong:8000/functions/v1/sync-transactions')$$);

create function public.claim_transaction_sync(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job private.sync_runs%rowtype;
  item private.plaid_items%rowtype;
begin
  update private.sync_runs set status = 'running', dispatch_token = null,
    lease_until = now() + interval '3 minutes'
    where dispatch_token = p_ticket and status = 'queued' and lease_until > now()
    returning * into job;
  if not found then return null; end if;
  select * into strict item from private.plaid_items where id = job.item_id;
  return jsonb_build_object('run_id', job.id, 'user_id', item.user_id,
    'plaid_item_id', item.plaid_item_id, 'ciphertext', item.access_token_ciphertext,
    'cursor', item.transactions_cursor, 'registered_webhook', item.registered_webhook);
end;
$$;

-- Lock Item before run, matching the dispatcher's lock order. A late response
-- from an expired worker cannot overwrite the new worker's results.
create function private.lock_transaction_sync(p_run_id uuid)
returns private.plaid_items language plpgsql set search_path = '' as $$
declare
  item private.plaid_items%rowtype;
begin
  select i.* into strict item from private.plaid_items i join private.sync_runs r on r.item_id = i.id
    where r.id = p_run_id for update of i;
  perform 1 from private.sync_runs where id = p_run_id and status = 'running'
    and lease_until > clock_timestamp() for update;
  if not found then raise exception 'Inactive synchronization'; end if;
  return item;
end;
$$;

create function public.fail_transaction_sync(p_run_id uuid, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
begin
  if p_error is null or p_error not in ('invalid_data','provider_error','pagination_error',
    'token_unavailable','write_failed','webhook_registration_failed') then
    raise exception 'Invalid failure code';
  end if;
  update private.sync_runs set status = 'failed', finished_at = now(), error_code = p_error
    where id = p_run_id;
  update private.plaid_items set last_error_code = p_error, sync_failures = sync_failures + 1,
    sync_requested = coalesce(sync_requested, 'retry'),
    sync_after = now() + interval '1 minute' * (1 << least(sync_failures, 6))
    where id = item.id;
end;
$$;

create function public.complete_transaction_sync(
  p_run_id uuid, p_start_cursor text, p_next_cursor text, p_pages integer,
  p_changes jsonb, p_registered_webhook text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
  change record;
  account uuid;
  n_added integer := 0;
  n_modified integer := 0;
  n_removed integer := 0;
begin
  if item.transactions_cursor is distinct from p_start_cursor
    or p_pages is null or p_pages < 1 or jsonb_typeof(p_changes) is distinct from 'array'
    or p_next_cursor is null or (p_next_cursor = '' and (p_start_cursor is not null or p_changes <> '[]'))
  then raise exception 'Invalid cursor or batch'; end if;

  -- Preserve provider ordering across pages, including multiple changes to one ID.
  for change in select * from jsonb_to_recordset(p_changes) as c(
    operation text, provider_account_id text, provider_transaction_id text,
    pending_transaction_provider_id text, transaction_date date, authorized_at timestamptz,
    posted_at timestamptz, merchant_name_raw text, description_raw text, amount_minor bigint,
    currency_code text, pending boolean, provider_category_primary text, provider_category_detailed text
  ) loop
    if nullif(change.provider_transaction_id, '') is null then raise exception 'Missing ID'; end if;
    select a.id into account from public.accounts a join private.plaid_item_accounts ia
      on ia.user_id = a.user_id and ia.account_id = a.id
      where ia.item_id = item.id and a.user_id = item.user_id and a.provider = 'plaid_sandbox'
        and a.provider_account_id = change.provider_account_id;
    if account is null then raise exception 'Unmapped Item account'; end if;

    if change.operation = 'removed' then
      update public.transactions set removed_at = now() where user_id = item.user_id
        and provider = 'plaid_sandbox' and provider_transaction_id = change.provider_transaction_id
        and account_id = account and removed_at is null;
      n_removed := n_removed + 1;
    elsif change.operation in ('added', 'modified') then
      insert into public.transactions as t (
        user_id, account_id, provider, provider_transaction_id, pending_transaction_provider_id,
        transaction_date, authorized_at, posted_at, merchant_name_raw, description_raw, amount_minor,
        currency_code, pending, provider_category_primary, provider_category_detailed,
        cashflow_type, cashflow_source
      ) values (
        item.user_id, account, 'plaid_sandbox', change.provider_transaction_id,
        change.pending_transaction_provider_id, change.transaction_date, change.authorized_at,
        change.posted_at, change.merchant_name_raw, change.description_raw, change.amount_minor,
        change.currency_code, change.pending, change.provider_category_primary,
        change.provider_category_detailed, 'adjustment', 'unclassified'
      ) on conflict (user_id, provider, provider_transaction_id) do update set
        pending_transaction_provider_id = excluded.pending_transaction_provider_id,
        transaction_date = excluded.transaction_date, authorized_at = excluded.authorized_at,
        posted_at = excluded.posted_at, merchant_name_raw = excluded.merchant_name_raw,
        description_raw = excluded.description_raw, amount_minor = excluded.amount_minor,
        currency_code = excluded.currency_code, pending = excluded.pending,
        provider_category_primary = excluded.provider_category_primary,
        provider_category_detailed = excluded.provider_category_detailed, removed_at = null
        where t.account_id = excluded.account_id;
      if not found then raise exception 'Transaction account mismatch'; end if;
      if change.operation = 'added' then n_added := n_added + 1;
      else n_modified := n_modified + 1; end if;
    else raise exception 'Invalid transaction operation'; end if;
  end loop;

  update private.plaid_items set transactions_cursor = nullif(p_next_cursor, ''),
    transactions_initialized = true, last_transactions_sync_at = now(),
    registered_webhook = p_registered_webhook, sync_failures = 0, last_error_code = null
    where id = item.id;
  update private.sync_runs set status = 'succeeded', finished_at = now(),
    pages = p_pages, added = n_added, modified = n_modified, removed = n_removed
    where id = p_run_id;
end;
$$;

revoke all on function private.enqueue_discovered_item(), private.queue_sandbox_sync(uuid),
  private.dispatch_transaction_sync(text), private.lock_transaction_sync(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.queue_plaid_webhook(text), public.claim_transaction_sync(uuid),
  public.fail_transaction_sync(uuid,text),
  public.complete_transaction_sync(uuid,text,text,integer,jsonb,text) from public, anon, authenticated;
grant execute on function public.queue_plaid_webhook(text), public.claim_transaction_sync(uuid),
  public.fail_transaction_sync(uuid,text),
  public.complete_transaction_sync(uuid,text,text,integer,jsonb,text) to service_role;
