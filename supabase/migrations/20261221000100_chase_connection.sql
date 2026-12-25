-- All existing attempts and Items were created by the Sandbox-only adapter.
alter table private.plaid_link_attempts
  add column environment text not null default 'sandbox' check (environment in ('sandbox','production')),
  add unique (user_id, id, environment);
alter table private.plaid_items
  add column environment text not null default 'sandbox' check (environment in ('sandbox','production')),
  add column provider text generated always as (
    case environment when 'sandbox' then 'plaid_sandbox' when 'production' then 'plaid' end
  ) stored,
  drop constraint plaid_items_plaid_item_id_key,
  add unique (environment, plaid_item_id),
  add foreign key (user_id, link_attempt_id, environment)
    references private.plaid_link_attempts(user_id, id, environment) on delete cascade;

-- Reserve the single live slot *before* calling Plaid. An ambiguous exchange
-- stays reserved until investigated, even after the Link token expires.
create unique index one_live_claim on private.plaid_link_attempts(user_id)
  where environment = 'production' and claimed_at is not null;
create unique index one_live_item on private.plaid_items(user_id)
  where environment = 'production';

alter table public.accounts drop constraint accounts_currency_required_for_balances,
  add constraint accounts_currency_required_for_balances check (
    currency_code is not null or (
      provider is not null and provider in ('plaid_sandbox','plaid')
      and current_balance_minor is null and available_balance_minor is null
    )
  );

-- Also enforce the environment boundary on the private association itself.
create function private.check_item_account_provider()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from private.plaid_items i join public.accounts a
      on a.user_id=i.user_id and a.provider=i.provider
    where i.id=new.item_id and i.user_id=new.user_id and a.id=new.account_id
  ) then raise exception 'Unmatched Item account provider'; end if;
  return new;
end;
$$;
revoke all on function private.check_item_account_provider() from public, anon, authenticated, service_role;
create trigger check_item_account_provider before insert or update on private.plaid_item_accounts
for each row execute function private.check_item_account_provider();

-- Only a database administrator configures the worker. No persistent credentials
-- are stored here or passed through pg_net.
create table private.transaction_worker (
  singleton boolean primary key default true check (singleton),
  environment text not null check (environment in ('sandbox','production')),
  worker_url text not null check (
    (environment = 'sandbox' and worker_url = 'http://kong:8000/functions/v1/sync-transactions')
    or worker_url ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/sync-transactions$'
  )
);
revoke all on private.transaction_worker from public, anon, authenticated, service_role;
insert into private.transaction_worker(environment, worker_url)
  values ('sandbox', 'http://kong:8000/functions/v1/sync-transactions');

create function public.production_link_state(p_user_id uuid, p_worker_url text)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'available', a.id is null and exists (
      select 1 from private.transaction_worker where environment='production' and worker_url=p_worker_url
    ),
    'resume', case when i.discovered_at is null then a.id end,
    'linked', i.discovered_at is not null
  )
  from (select p_user_id as user_id) u
  left join private.plaid_link_attempts a on a.user_id=u.user_id
    and a.environment='production' and a.claimed_at is not null
  left join private.plaid_items i on i.link_attempt_id=a.id;
$$;

-- Called after an explicit exchange rejection or confirmed removal of a
-- non-Chase Item. Never release an imported or indeterminate connection.
create function public.release_failed_link(p_user_id uuid, p_attempt_id uuid, p_removed boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from private.plaid_link_attempts where id=p_attempt_id and user_id=p_user_id
    and environment='production' and claimed_at is not null for update;
  if not found then raise exception 'Invalid production attempt'; end if;
  perform 1 from private.plaid_items where link_attempt_id=p_attempt_id for update;
  if found is distinct from p_removed or exists (
    select 1 from private.plaid_items where link_attempt_id=p_attempt_id and discovered_at is not null
  ) then raise exception 'Cannot release this attempt'; end if;
  delete from private.plaid_link_attempts where id=p_attempt_id;
end;
$$;

-- Replace the Sandbox-only signatures, retaining Sandbox defaults for local callers.
drop function public.create_plaid_link_attempt(uuid,timestamptz);
drop function public.claim_plaid_link_attempt(uuid,uuid,boolean);
drop function public.save_plaid_link_item(uuid,uuid,text,text);
drop function public.finish_plaid_account_discovery(uuid,uuid,text,text,jsonb);
drop function public.queue_plaid_webhook(text);
drop function public.claim_transaction_sync(uuid);
drop function private.dispatch_transaction_sync(text);

create function public.create_plaid_link_attempt(p_user_id uuid, p_expires_at timestamptz, p_environment text default 'sandbox')
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into private.plaid_link_attempts (user_id, expires_at, environment)
  values (p_user_id, p_expires_at, p_environment)
  returning id;
$$;

create function public.claim_plaid_link_attempt(p_user_id uuid, p_attempt_id uuid, p_has_token boolean, p_environment text default 'sandbox')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt private.plaid_link_attempts%rowtype;
  item private.plaid_items%rowtype;
begin
  select * into attempt from private.plaid_link_attempts
  where user_id = p_user_id and id = p_attempt_id and environment = p_environment
  for update;
  if not found then
    return jsonb_build_object('status', 'restart');
  end if;

  select * into item from private.plaid_items
  where user_id = p_user_id and link_attempt_id = attempt.id;
  if found then
    if item.discovered_at is not null then
      return jsonb_build_object('status', 'ready');
    end if;
    return jsonb_build_object(
      'status', 'discover',
      'item_id', item.plaid_item_id,
      'ciphertext', item.access_token_ciphertext
    );
  end if;

  if attempt.claimed_at is not null then
    -- An exchange can be in flight. Never reuse a token after a claim times out.
    if attempt.claimed_at > now() - interval '1 minute' then
      return jsonb_build_object('status', 'busy');
    elsif p_environment = 'production' then
      return jsonb_build_object('status', 'review');
    end if;
  elsif p_has_token and attempt.expires_at > now() then
    begin
      update private.plaid_link_attempts set claimed_at = now() where id = attempt.id;
    exception when unique_violation then
      return jsonb_build_object('status','restart');
    end;
    return jsonb_build_object('status', 'exchange');
  end if;

  return jsonb_build_object('status', 'restart');
end;
$$;

create function public.save_plaid_link_item(
  p_user_id uuid, p_attempt_id uuid, p_item_id text, p_ciphertext text, p_environment text default 'sandbox')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from private.plaid_link_attempts
  where user_id = p_user_id and id = p_attempt_id and environment = p_environment and claimed_at is not null
  for update;
  if not found then
    raise exception 'Invalid Plaid link attempt';
  end if;

  insert into private.plaid_items (user_id, link_attempt_id, plaid_item_id, access_token_ciphertext, environment)
  values (p_user_id, p_attempt_id, p_item_id, p_ciphertext, p_environment)
  on conflict (link_attempt_id) do nothing;
end;
$$;

create function public.finish_plaid_account_discovery(
  p_user_id uuid, p_attempt_id uuid, p_institution_id text, p_institution_name text, p_accounts jsonb, p_environment text default 'sandbox')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item private.plaid_items%rowtype;
  institution_id uuid;
begin
  select * into item from private.plaid_items
  where user_id = p_user_id and link_attempt_id = p_attempt_id and environment = p_environment
  for update;
  if not found then
    raise exception 'Plaid Item unavailable';
  end if;
  if item.discovered_at is not null then
    return;
  end if;

  if p_environment='production' and (p_institution_id is distinct from 'ins_56'
    or coalesce(jsonb_array_length(p_accounts),0)=0) then
    raise exception 'Expected Chase accounts';
  end if;

  insert into public.institutions (user_id, provider, provider_institution_id, name)
  values (p_user_id, item.provider, p_institution_id, p_institution_name)
  on conflict (user_id, provider, provider_institution_id) do update set name = excluded.name
  returning id into institution_id;

  with upserted_accounts as (
    insert into public.accounts (
      user_id, institution_id, provider, provider_account_id, name, official_name, type, subtype,
      current_balance_minor, available_balance_minor, currency_code, balance_as_of
    )
    select p_user_id, institution_id, item.provider, account.provider_account_id,
      account.name, account.official_name, account.type, account.subtype,
      account.current_balance_minor, account.available_balance_minor, account.currency_code, account.balance_as_of
    from jsonb_to_recordset(p_accounts) as account (
      provider_account_id text, name text, official_name text, type text, subtype text,
      current_balance_minor bigint, available_balance_minor bigint, currency_code text, balance_as_of timestamptz
    )
    order by account.provider_account_id
    on conflict (user_id, provider, provider_account_id) do update set
      institution_id = excluded.institution_id,
      name = excluded.name,
      official_name = excluded.official_name,
      type = excluded.type,
      subtype = excluded.subtype,
      current_balance_minor = excluded.current_balance_minor,
      available_balance_minor = excluded.available_balance_minor,
      currency_code = excluded.currency_code,
      balance_as_of = excluded.balance_as_of
    returning id
  )
  insert into private.plaid_item_accounts (user_id, item_id, account_id)
  select p_user_id, item.id, id from upserted_accounts;

  update private.plaid_items set discovered_at = now() where id = item.id;
end;
$$;

create or replace function private.queue_sandbox_sync(p_item_id uuid default null)
returns void language sql set search_path = '' as $$
  update private.plaid_items set sync_requested = 'manual', sync_after = now(), sync_failures = 0
  where environment='sandbox' and discovered_at is not null and (p_item_id is null or id = p_item_id);
$$;

-- Production retries must identify one owner. Never queue an entire deployment.
create function private.queue_chase_sync(p_user_id uuid)
returns void language sql set search_path = '' as $$
  update private.plaid_items set sync_requested='manual', sync_after=now(), sync_failures=0
  where user_id=p_user_id and environment='production' and discovered_at is not null;
$$;
revoke all on function private.queue_chase_sync(uuid) from public, anon, authenticated, service_role;

create function public.queue_plaid_webhook(p_plaid_item_id text, p_environment text default 'sandbox')
returns void language sql security definer set search_path = '' as $$
  update private.plaid_items set last_webhook_at = now(),
    sync_requested = coalesce(sync_requested, 'webhook'),
    sync_after = case when sync_requested is null then now() else sync_after end
  where environment=p_environment and plaid_item_id = p_plaid_item_id and discovered_at is not null;
$$;

create function private.dispatch_transaction_sync(p_worker_url text, p_environment text default 'sandbox')
returns void language plpgsql set search_path = '' as $$
declare
  item private.plaid_items%rowtype;
  ticket uuid;
begin
  for item in
    select i.* from private.plaid_items i
    left join private.sync_runs r on r.item_id = i.id and r.finished_at is null
    where i.environment=p_environment and i.discovered_at is not null and (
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

select cron.unschedule('sandbox-transaction-worker');
select cron.schedule('transaction-worker', '* * * * *',
  $$select private.dispatch_transaction_sync(worker_url, environment) from private.transaction_worker$$);

create function public.claim_transaction_sync(p_ticket uuid, p_environment text default 'sandbox')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job private.sync_runs%rowtype;
  item private.plaid_items%rowtype;
begin
  update private.sync_runs set status = 'running', dispatch_token = null,
    lease_until = now() + interval '3 minutes'
    where dispatch_token = p_ticket and item_id in (select id from private.plaid_items where environment=p_environment)
       and status = 'queued' and lease_until > now()
    returning * into job;
  if not found then return null; end if;
  select * into strict item from private.plaid_items where id = job.item_id;
  return jsonb_build_object('run_id', job.id, 'user_id', item.user_id,
    'plaid_item_id', item.plaid_item_id, 'ciphertext', item.access_token_ciphertext,
    'cursor', item.transactions_cursor, 'registered_webhook', item.registered_webhook);
end;
$$;

create or replace function public.complete_transaction_sync(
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
      where ia.item_id = item.id and a.user_id = item.user_id and a.provider = item.provider
        and a.provider_account_id = change.provider_account_id;
    if account is null then raise exception 'Unmapped Item account'; end if;

    if change.operation = 'removed' then
      update public.transactions set removed_at = now() where user_id = item.user_id
        and provider = item.provider and provider_transaction_id = change.provider_transaction_id
        and account_id = account and removed_at is null;
      n_removed := n_removed + 1;
    elsif change.operation in ('added', 'modified') then
      insert into public.transactions as t (
        user_id, account_id, provider, provider_transaction_id, pending_transaction_provider_id,
        transaction_date, authorized_at, posted_at, merchant_name_raw, description_raw, amount_minor,
        currency_code, pending, provider_category_primary, provider_category_detailed,
        cashflow_type, cashflow_source
      ) values (
        item.user_id, account, item.provider, change.provider_transaction_id,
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

revoke all on function private.dispatch_transaction_sync(text,text)
  from public, anon, authenticated, service_role;
revoke all on function public.production_link_state(uuid,text),
  public.release_failed_link(uuid,uuid,boolean),
  public.create_plaid_link_attempt(uuid,timestamptz,text),
  public.claim_plaid_link_attempt(uuid,uuid,boolean,text),
  public.save_plaid_link_item(uuid,uuid,text,text,text),
  public.finish_plaid_account_discovery(uuid,uuid,text,text,jsonb,text),
  public.queue_plaid_webhook(text,text),
  public.claim_transaction_sync(uuid,text)
  from public, anon, authenticated;
grant execute on function public.production_link_state(uuid,text),
  public.release_failed_link(uuid,uuid,boolean),
  public.create_plaid_link_attempt(uuid,timestamptz,text),
  public.claim_plaid_link_attempt(uuid,uuid,boolean,text),
  public.save_plaid_link_item(uuid,uuid,text,text,text),
  public.finish_plaid_account_discovery(uuid,uuid,text,text,jsonb,text),
  public.queue_plaid_webhook(text,text),
  public.claim_transaction_sync(uuid,text)
  to service_role;
