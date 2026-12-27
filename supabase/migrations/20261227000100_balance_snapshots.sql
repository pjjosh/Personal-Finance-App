-- An existing balance may predate this migration. Do not invent a receipt time.
alter table public.accounts add column balance_observed_at timestamptz;

create table public.balance_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('plaid','plaid_sandbox')),
  account_id uuid not null,
  snapshot_date date not null,
  balance_minor bigint not null,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  source_updated_at timestamptz,
  observed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(user_id,provider,account_id) references public.accounts(user_id,provider,id),
  unique(account_id,snapshot_date)
);
create index balance_history_owner on public.balance_snapshots(user_id,provider,snapshot_date);
alter table public.balance_snapshots enable row level security;
revoke all on public.balance_snapshots from public,anon,authenticated,service_role;
grant select on public.balance_snapshots to authenticated;
create policy read_own_snapshots on public.balance_snapshots for select to authenticated
  using (user_id=(select auth.uid()));

-- Discovery, holdings and transaction imports all write accounts. Ignore older
-- dated observations without preventing unrelated account metadata changes.
create function private.observe_account_balance() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and new.balance_as_of < old.balance_as_of then
    new.current_balance_minor := old.current_balance_minor;
    new.available_balance_minor := old.available_balance_minor;
    new.currency_code := old.currency_code;
    new.balance_as_of := old.balance_as_of;
    new.balance_observed_at := old.balance_observed_at;
  else
    new.balance_observed_at := case when new.current_balance_minor is not null then clock_timestamp() end;
  end if;
  return new;
end;
$$;
create trigger observe_account_balance before insert or update of current_balance_minor on public.accounts
  for each row execute function private.observe_account_balance();

-- Both paths write the same day key. An hourly sweep racing an import must
-- never replace a newer observation or advance the freshness of a quiet account.
create function private.capture_daily_balance_snapshots(p_account uuid default null, p_at timestamptz default now())
returns void language sql set search_path='' as $$
  insert into public.balance_snapshots as s
    (user_id,provider,account_id,snapshot_date,balance_minor,currency_code,source_updated_at,observed_at)
  select a.user_id,a.provider,a.id,(p_at at time zone p.timezone)::date,
    a.current_balance_minor,a.currency_code,a.balance_as_of,a.balance_observed_at
  from public.accounts a join public.profiles p using(user_id)
  where a.provider in ('plaid','plaid_sandbox') and a.is_active
    and a.current_balance_minor is not null and (p_account is null or a.id=p_account)
    and (p_account is not null or not exists (
      select from public.balance_snapshots b
      where b.account_id=a.id and b.snapshot_date=(p_at at time zone p.timezone)::date
    ))
  order by a.id
  on conflict(account_id,snapshot_date) do update set
    balance_minor=excluded.balance_minor,currency_code=excluded.currency_code,
    source_updated_at=excluded.source_updated_at,observed_at=excluded.observed_at,updated_at=clock_timestamp()
  where excluded.observed_at > coalesce(s.observed_at,'-infinity'::timestamptz);
$$;

create function private.snapshot_account_balance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform private.capture_daily_balance_snapshots(new.id,clock_timestamp());
  return null;
end;
$$;
create trigger snapshot_account_balance after insert or update of current_balance_minor,is_active on public.accounts
  for each row when (new.current_balance_minor is not null and new.is_active)
  execute function private.snapshot_account_balance();

revoke all on function private.observe_account_balance(),private.snapshot_account_balance(),
  private.capture_daily_balance_snapshots(uuid,timestamptz) from public,anon,authenticated,service_role;

select private.capture_daily_balance_snapshots();
select cron.schedule('daily-balance-snapshots','0 * * * *','select private.capture_daily_balance_snapshots()');

-- Preserve the six-argument entry point during rollout. A failed mapping
-- rolls back the entire completion, including classification and cursor writes.
create function public.complete_transaction_sync(
  p_run_id uuid,p_start_cursor text,p_next_cursor text,p_pages integer,
  p_changes jsonb,p_registered_webhook text,p_balances jsonb
) returns void language plpgsql security definer set search_path='' as $$
declare
  item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
  written integer;
begin
  if item.product <> 'transactions' or jsonb_typeof(p_balances) is distinct from 'array'
    then raise exception 'Invalid transaction balances'; end if;
  perform public.complete_transaction_sync(p_run_id,p_start_cursor,p_next_cursor,p_pages,p_changes,p_registered_webhook);
  update public.accounts a set current_balance_minor=b.balance,available_balance_minor=b.available,
    currency_code=b.currency,balance_as_of=b.as_of
  from jsonb_to_recordset(p_balances) b(account text,balance bigint,available bigint,currency text,as_of timestamptz),
    private.plaid_item_accounts m
  where m.item_id=item.id and m.user_id=item.user_id and m.account_id=a.id
    and a.user_id=item.user_id and a.provider=item.provider and a.provider_account_id=b.account
    and a.type <> 'investment' and b.balance is not null and b.currency is not null;
  get diagnostics written = row_count;
  if written <> jsonb_array_length(p_balances) then raise exception 'Invalid balance mapping'; end if;
end;
$$;
revoke all on function public.complete_transaction_sync(uuid,text,text,integer,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.complete_transaction_sync(uuid,text,text,integer,jsonb,text,jsonb) to service_role;
