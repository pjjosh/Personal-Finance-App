-- Existing Items retain their Transactions cursor and the one-Item Chase gate.
alter table private.hosted_links add column product text not null default 'transactions'
  check (product='transactions' or (product='investments' and environment='sandbox'));
alter table private.plaid_items add column product text not null default 'transactions'
  check (product='transactions' or (product='investments' and environment='sandbox'));
alter table public.accounts add unique(user_id,provider,id);

create table public.securities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('plaid_sandbox','plaid')),
  provider_security_id text not null,
  name text, ticker_symbol text, type text, subtype text,
  is_cash_equivalent boolean not null,
  currency_code text check (currency_code ~ '^[A-Z]{3}$'),
  close_price numeric, close_price_as_of date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,provider,provider_security_id),
  unique(user_id,provider,id)
);

create table public.holdings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  account_id uuid not null,
  security_id uuid not null,
  quantity numeric not null,
  institution_price numeric,
  institution_value_minor bigint,
  cost_basis_minor bigint,
  currency_code text check (currency_code ~ '^[A-Z]{3}$'),
  price_as_of date,
  updated_at timestamptz not null default now(),
  foreign key(user_id,provider,account_id) references public.accounts(user_id,provider,id),
  foreign key(user_id,provider,security_id) references public.securities(user_id,provider,id),
  unique nulls not distinct(account_id,security_id,currency_code)
);

create table public.investment_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  account_id uuid not null,
  security_id uuid,
  provider_investment_transaction_id text not null,
  transaction_date date not null,
  activity_type text not null check (activity_type in
    ('buy','sell','dividend','interest','fee','transfer','reinvestment','other')),
  activity_subtype text, description text,
  quantity numeric, price numeric, amount_minor bigint, fees_minor bigint,
  currency_code text check (currency_code ~ '^[A-Z]{3}$'),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(user_id,provider,account_id) references public.accounts(user_id,provider,id),
  foreign key(user_id,provider,security_id) references public.securities(user_id,provider,id),
  unique(user_id,provider,provider_investment_transaction_id)
);
create index investment_activity_page on public.investment_transactions(account_id,transaction_date desc,id desc)
  where removed_at is null;

revoke all on public.securities,public.holdings,public.investment_transactions from public,anon,authenticated,service_role;
grant select on public.securities,public.holdings,public.investment_transactions to authenticated;
alter table public.securities enable row level security;
alter table public.holdings enable row level security;
alter table public.investment_transactions enable row level security;
create policy owner_securities on public.securities for select to authenticated using ((select auth.uid())=user_id);
create policy owner_holdings on public.holdings for select to authenticated using ((select auth.uid())=user_id);
create policy owner_investment_activity on public.investment_transactions for select to authenticated using ((select auth.uid())=user_id);

-- A repair keeps the original Item and its product.
create function public.reserve_investment_link(p_user_id uuid,p_environment text,p_worker_url text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare reservation jsonb;
begin
  if p_environment is distinct from 'sandbox' then return null; end if;
  reservation := public.reserve_hosted_link(p_user_id,p_environment,p_worker_url,null);
  update private.hosted_links set product='investments' where attempt_id=(reservation->>'id')::uuid;
  return reservation;
end;
$$;

-- One outstanding run per Item, independent backoff and freshness per stream.
alter table private.sync_runs add column stream text not null default 'transactions'
  check (stream in ('transactions','holdings','activity')),
  add column range_start date, add column range_end date;
create table private.investment_queue (
  item_id uuid not null references private.plaid_items(id) on delete cascade,
  stream text not null check (stream in ('holdings','activity')),
  requested text,
  full_history boolean not null default false,
  due timestamptz not null default now(),
  failures integer not null default 0,
  last_success timestamptz,
  last_error text,
  primary key (item_id,stream)
);
revoke all on private.investment_queue from public,anon,authenticated,service_role;

-- Runs after enqueue_discovered_item (alphabetical trigger order). Route manual
-- retries, LOGIN_REPAIRED and update mode through the same path as discovery.
create function private.route_investment_request() returns trigger language plpgsql set search_path='' as $$
begin
  if new.sync_requested in ('initial','manual') then
    if not exists (select 1 from private.plaid_item_accounts m join public.accounts a on a.id=m.account_id
      where m.item_id=new.id and a.type='investment') then raise exception 'Missing investment account'; end if;
    insert into private.investment_queue(item_id,stream,requested,full_history)
      values (new.id,'holdings',new.sync_requested,false),(new.id,'activity',new.sync_requested,true)
      on conflict(item_id,stream) do update set requested=excluded.requested,full_history=excluded.full_history,
        due=now(),failures=0;
  end if;
  new.sync_requested := null;
  return new;
end;
$$;
create trigger route_investment_request before update on private.plaid_items
  for each row when (new.product='investments' and new.sync_requested is not null)
  execute function private.route_investment_request();
revoke all on function private.route_investment_request() from public,anon,authenticated,service_role;

create function public.queue_investment_webhook(p_environment text,p_plaid_item_id text,p_stream text,p_full boolean)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  update private.plaid_items set last_webhook_at=now()
    where environment=p_environment and plaid_item_id=p_plaid_item_id and product='investments'
    returning id into target;
  -- The initial full import covers notifications received before discovery.
  update private.investment_queue set requested=case when requested='history_check' then 'webhook' else coalesce(requested,'webhook') end,
    due=case when requested='history_check' then now() else due end,
    full_history=full_history or p_full where item_id=target and stream=p_stream;
end;
$$;

-- Keep ledger tickets, webhooks and expiry handling isolated from Investments.
create or replace function private.dispatch_transaction_sync(p_worker_url text, p_environment text default 'sandbox')
returns void language plpgsql set search_path = '' as $$
declare
  item private.plaid_items%rowtype;
  ticket uuid;
begin
  for item in
    select i.* from private.plaid_items i
    left join private.sync_runs r on r.item_id = i.id and r.finished_at is null
    where i.product='transactions' and i.environment=p_environment and i.discovered_at is not null and (
      (r.id is null and i.attention is distinct from 'login_required' and i.sync_requested is not null and i.sync_after <= now())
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

create or replace function public.claim_transaction_sync(p_ticket uuid, p_environment text default 'sandbox')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job private.sync_runs%rowtype;
  item private.plaid_items%rowtype;
begin
  update private.sync_runs set status = 'running', dispatch_token = null,
    lease_until = now() + interval '3 minutes'
    where stream='transactions' and dispatch_token = p_ticket and item_id in (select id from private.plaid_items where environment=p_environment)
       and status = 'queued' and lease_until > now()
    returning * into job;
  if not found then return null; end if;
  select * into strict item from private.plaid_items where id = job.item_id;
  return jsonb_build_object('run_id', job.id, 'user_id', item.user_id,
    'plaid_item_id', item.plaid_item_id, 'ciphertext', item.access_token_ciphertext,
    'cursor', item.transactions_cursor, 'registered_webhook', item.registered_webhook);
end;
$$;

create or replace function public.queue_plaid_webhook(p_plaid_item_id text, p_environment text default 'sandbox')
returns void language sql security definer set search_path = '' as $$
  update private.plaid_items set last_webhook_at = now(),
    sync_requested = coalesce(sync_requested, 'webhook'),
    sync_after = case when sync_requested is null then now() else sync_after end
  where product='transactions' and environment=p_environment and plaid_item_id = p_plaid_item_id and discovered_at is not null;
$$;

create or replace function public.claim_hosted_job(p_environment text,p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  h private.hosted_links%rowtype;
  item private.plaid_items%rowtype;
begin
  update private.hosted_links set ticket=null,lease=gen_random_uuid(),next_check=now()+interval '90 seconds'
    where environment=p_environment and ticket=p_ticket and next_check>now() returning * into h;
  if not found then return null; end if;
  select * into item from private.plaid_items where user_id=h.user_id and environment=h.environment
    and (id=h.target or link_attempt_id=h.attempt_id);
  return jsonb_build_object('id',h.attempt_id,'product',coalesce(item.product,h.product),'user_id',h.user_id,'lease',h.lease,'encrypted_link',h.encrypted_link,
    'session_id',h.session_id,'outcome',h.outcome,'update',h.target is not null,'institution',h.institution,
    'item_id',item.plaid_item_id,'ciphertext',item.access_token_ciphertext);
end;
$$;

create or replace function public.checkpoint_hosted_item(p_lease uuid,p_item_id text,p_ciphertext text)
returns void language plpgsql security definer set search_path='' as $$
declare h private.hosted_links%rowtype;
begin
  update private.hosted_links set state='discovering' where lease=p_lease and state='exchanging'
    and target is null returning * into h;
  if not found then raise exception 'Invalid lease'; end if;
  perform public.save_plaid_link_item(h.user_id,h.attempt_id,p_item_id,p_ciphertext,h.environment);
  update private.plaid_items set product=h.product where link_attempt_id=h.attempt_id;
end;
$$;


create function private.retry_investment(p_run uuid,p_code text)
returns void language plpgsql set search_path='' as $$
declare job private.sync_runs%rowtype;
begin
  update private.sync_runs set finished_at=now(),status='failed',error_code=p_code,dispatch_token=null
    where id=p_run and stream<>'transactions' and finished_at is null returning * into strict job;
  update private.investment_queue set requested=coalesce(requested,'retry'),last_error=p_code,
    full_history=full_history or stream='activity',failures=failures+1,
    due=now()+interval '1 minute'*(1<<least(failures,6))
    where item_id=job.item_id and stream=job.stream;
  if p_code='login_required' then
    update private.plaid_items set attention='login_required' where id=job.item_id;
  end if;
end;
$$;

create function private.dispatch_investments() returns void language plpgsql set search_path='' as $$
declare
  worker private.transaction_worker%rowtype;
  target uuid;
  job private.sync_runs%rowtype;
  task private.investment_queue%rowtype;
begin
  select * into strict worker from private.transaction_worker;
  for target in
    select i.id from private.plaid_items i
    where i.product='investments' and i.environment=worker.environment and i.discovered_at is not null
      and (exists(select from private.investment_queue q where q.item_id=i.id and q.requested is not null
        and q.due<=now() and i.attention is distinct from 'login_required')
        or exists(select from private.sync_runs r where r.item_id=i.id and r.finished_at is null and r.lease_until<=now()))
    for update skip locked
  loop
    select * into job from private.sync_runs where item_id=target and finished_at is null for update;
    if found then
      if job.lease_until<=now() then perform private.retry_investment(job.id,'lease_expired'); end if;
      continue;
    end if;
    select * into strict task from private.investment_queue where item_id=target and requested is not null
      and due<=now() order by last_success nulls first,due,stream desc limit 1 for update;
    insert into private.sync_runs(user_id,item_id,stream,reason,status,lease_until,range_start,range_end)
      select user_id,target,task.stream,task.requested,'queued',now()+interval '90 seconds',
        case when task.stream='activity' then
          case when task.full_history or task.last_success is null then (current_date-interval '24 months')::date
            else greatest(task.last_success::date-30,(current_date-interval '24 months')::date) end end,
        case when task.stream='activity' then current_date end
      from private.plaid_items where id=target returning * into job;
    update private.investment_queue set requested=null,full_history=false where item_id=target and stream=task.stream;
    perform net.http_post(url:=replace(worker.worker_url,'/sync-transactions','/sync-investments'),
      body:=jsonb_build_object('ticket',job.dispatch_token),timeout_milliseconds:=120000);
  end loop;
end;
$$;
revoke all on function private.dispatch_investments(),private.retry_investment(uuid,text) from public,anon,authenticated,service_role;
select cron.schedule('investment-worker','* * * * *','select private.dispatch_investments()');

create function public.claim_investment_sync(p_ticket uuid,p_environment text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job private.sync_runs%rowtype; item private.plaid_items%rowtype;
begin
  update private.sync_runs set status='running',dispatch_token=null,lease_until=now()+interval '3 minutes'
    where dispatch_token=p_ticket and stream<>'transactions' and status='queued' and lease_until>now()
      and item_id in (select id from private.plaid_items where environment=p_environment and product='investments'
        and attention is distinct from 'login_required') returning * into job;
  if not found then return null; end if;
  select * into strict item from private.plaid_items where id=job.item_id;
  return jsonb_build_object('run_id',job.id,'user_id',item.user_id,'plaid_item_id',item.plaid_item_id,
    'ciphertext',item.access_token_ciphertext,'registered_webhook',item.registered_webhook,
    'stream',job.stream,'start',job.range_start,'end',job.range_end);
end;
$$;

create function public.fail_investment_sync(p_run_id uuid,p_error text)
returns void language plpgsql security definer set search_path='' as $$
declare item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
begin
  if item.product<>'investments' or p_error is null or p_error not in
    ('login_required','invalid_data','provider_error','pagination_error','token_unavailable','write_failed','not_ready')
    then raise exception 'Invalid investment failure'; end if;
  perform private.retry_investment(p_run_id,p_error);
end;
$$;

-- Only expose health for the caller's mapped, visible investment accounts.
create function public.investment_status(p_provider text)
returns table(account_id uuid,holdings_at timestamptz,activity_at timestamptz,health text)
language sql stable security definer set search_path='' as $$
  select a.id,h.last_success,t.last_success,
    case when i.attention is not null then 'needs_attention'
      when h.last_error='not_ready' or t.last_error='not_ready' then 'syncing'
      when h.last_error is not null or t.last_error is not null then 'error'
      when h.requested is not null or t.requested is not null
        or exists(select from private.sync_runs r where r.item_id=i.id and r.finished_at is null) then 'syncing'
      when h.last_success<now()-interval '5 days' then 'stale' else 'healthy' end
  from public.accounts a join private.plaid_item_accounts m on a.id=m.account_id and a.user_id=m.user_id
  join private.plaid_items i on i.id=m.item_id
  join private.investment_queue h on h.item_id=i.id and h.stream='holdings'
  join private.investment_queue t on t.item_id=i.id and t.stream='activity'
  where a.user_id=auth.uid() and a.provider=p_provider and i.provider=p_provider and i.product='investments'
    and a.type='investment' and a.is_active and not a.is_hidden;
$$;
revoke all on function public.investment_status(text) from public,anon,authenticated,service_role;
grant execute on function public.investment_status(text) to authenticated;

-- Validate every account and security reference before treating a response as
-- authoritative. Never infer a sale from a missing account or a partial page.
create function public.complete_investment_sync(p_run_id uuid,p_batch jsonb,p_registered_webhook text)
returns void language plpgsql security definer set search_path='' as $$
declare
  item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
  job private.sync_runs%rowtype;
  scope uuid[];
  retained uuid[];
  n_removed integer;
  n_added integer;
  n_modified integer;
begin
  select * into strict job from private.sync_runs where id=p_run_id;
  if item.product<>'investments' or job.stream is distinct from p_batch->>'stream'
    or (p_batch->>'pages')::integer is null or (p_batch->>'pages')::integer<1
    or jsonb_typeof(p_batch->'accounts') is distinct from 'array'
    or jsonb_typeof(p_batch->'securities') is distinct from 'array'
    or jsonb_typeof(p_batch->'rows') is distinct from 'array'
    or jsonb_array_length(p_batch->'rows') is distinct from (p_batch->>'total')::integer
    then raise exception 'Incomplete investment import'; end if;
  select array_agg(a.id) into scope from private.plaid_item_accounts m
    join public.accounts a on a.id=m.account_id and a.user_id=m.user_id
    where m.item_id=item.id and a.provider=item.provider and a.type='investment';
  if scope is null or cardinality(scope)<>jsonb_array_length(p_batch->'accounts')
    or cardinality(scope)<>(select count(distinct a.id) from jsonb_to_recordset(p_batch->'accounts') x(account text)
      join public.accounts a on a.provider_account_id=x.account and a.id=any(scope))
    then raise exception 'Incomplete investment accounts'; end if;

  insert into public.securities as s(user_id,provider,provider_security_id,name,ticker_symbol,type,subtype,
    is_cash_equivalent,currency_code,close_price,close_price_as_of)
  select item.user_id,item.provider,x.security,x.name,x.ticker,x.type,x.subtype,x.cash,x.currency,x.price,x.as_of
    from jsonb_to_recordset(p_batch->'securities') x(security text,name text,ticker text,type text,subtype text,
      cash boolean,currency text,price numeric,as_of date) order by x.security
  on conflict(user_id,provider,provider_security_id) do update set
    name=coalesce(excluded.name,s.name),ticker_symbol=coalesce(excluded.ticker_symbol,s.ticker_symbol),
    type=coalesce(excluded.type,s.type),subtype=coalesce(excluded.subtype,s.subtype),
    is_cash_equivalent=excluded.is_cash_equivalent,currency_code=excluded.currency_code,
    close_price=excluded.close_price,close_price_as_of=excluded.close_price_as_of,updated_at=now()
  where s.close_price_as_of is null or excluded.close_price_as_of>=s.close_price_as_of;

  if exists(select from jsonb_to_recordset(p_batch->'rows') x(account text,security text)
    left join public.accounts a on a.id=any(scope) and a.provider_account_id=x.account
    left join public.securities s on s.user_id=item.user_id and s.provider=item.provider and s.provider_security_id=x.security
    where a.id is null or (s.id is null and (job.stream='holdings' or x.security is not null)))
    then raise exception 'Unknown investment mapping'; end if;

  if job.stream='holdings' then
    update public.accounts a set current_balance_minor=x.balance,available_balance_minor=x.available,
      currency_code=x.currency,balance_as_of=x.as_of
      from jsonb_to_recordset(p_batch->'accounts') x(account text,balance bigint,available bigint,currency text,as_of timestamptz)
      where a.id=any(scope) and a.provider_account_id=x.account;

    -- A retirement account may report multiple contribution sources for the
    -- same security. Do not show a partial cost basis as a complete one.
    with positions as (
      select a.id account_id,s.id security_id,x.currency,sum(x.quantity) quantity,
        case when count(x.price)=count(*) and min(x.price)=max(x.price) then min(x.price) end price,
        case when count(x.value)=count(*) then sum(x.value) end market_value,
        case when count(x.basis)=count(*) then sum(x.basis) end basis,min(x.as_of) as_of
      from jsonb_to_recordset(p_batch->'rows') x(account text,security text,currency text,quantity numeric,
        price numeric,value bigint,basis bigint,as_of date)
      join public.accounts a on a.id=any(scope) and a.provider_account_id=x.account
      join public.securities s on s.user_id=item.user_id and s.provider=item.provider and s.provider_security_id=x.security
      group by a.id,s.id,x.currency
    ), written as (
      insert into public.holdings(user_id,provider,account_id,security_id,currency_code,quantity,
        institution_price,institution_value_minor,cost_basis_minor,price_as_of)
      select item.user_id,item.provider,account_id,security_id,currency,quantity,price,market_value,basis,as_of from positions
      on conflict(account_id,security_id,currency_code) do update set quantity=excluded.quantity,
        institution_price=excluded.institution_price,institution_value_minor=excluded.institution_value_minor,
        cost_basis_minor=excluded.cost_basis_minor,price_as_of=excluded.price_as_of,updated_at=now()
      returning id, (xmax=0) inserted
    ) select coalesce(array_agg(id),'{}'),count(*) filter(where inserted),count(*) filter(where not inserted)
      into retained,n_added,n_modified from written;
    delete from public.holdings where account_id=any(scope) and not(id=any(retained));
  else
    if exists(select from jsonb_to_recordset(p_batch->'rows') x(date date)
      where x.date not between job.range_start and job.range_end) then raise exception 'Activity out of range'; end if;
    with written as (
      insert into public.investment_transactions as t(user_id,provider,account_id,security_id,
        provider_investment_transaction_id,transaction_date,activity_type,activity_subtype,description,
        quantity,price,amount_minor,fees_minor,currency_code)
      select item.user_id,item.provider,a.id,s.id,x.transaction_id,x.date,x.kind,x.subtype,x.description,
        x.quantity,x.price,x.amount,x.fees,x.currency
      from jsonb_to_recordset(p_batch->'rows') x(account text,security text,transaction_id text,date date,
        kind text,subtype text,description text,quantity numeric,price numeric,amount bigint,fees bigint,currency text)
      join public.accounts a on a.id=any(scope) and a.provider_account_id=x.account
      left join public.securities s on s.user_id=item.user_id and s.provider=item.provider and s.provider_security_id=x.security
      on conflict(user_id,provider,provider_investment_transaction_id) do update set
        security_id=excluded.security_id,transaction_date=excluded.transaction_date,activity_type=excluded.activity_type,
        activity_subtype=excluded.activity_subtype,description=excluded.description,quantity=excluded.quantity,
        price=excluded.price,amount_minor=excluded.amount_minor,fees_minor=excluded.fees_minor,
        currency_code=excluded.currency_code,removed_at=null,updated_at=now()
        where t.account_id=excluded.account_id
      returning id,(xmax=0) inserted
    ) select coalesce(array_agg(id),'{}'),count(*) filter(where inserted),count(*) filter(where not inserted)
      into retained,n_added,n_modified from written;
    if cardinality(retained)<>jsonb_array_length(p_batch->'rows') then raise exception 'Activity account changed'; end if;
    update public.investment_transactions set removed_at=now(),updated_at=now()
      where account_id=any(scope) and transaction_date between job.range_start and job.range_end
        and removed_at is null and not(id=any(retained));
  end if;
  get diagnostics n_removed=row_count;
  update private.plaid_items set registered_webhook=p_registered_webhook where id=item.id;
  -- The first successful response can contain just the most recent month.
  -- One follow-up also covers local development without a public callback.
  update private.investment_queue set requested=coalesce(requested,'history_check'),full_history=true,
    due=case when requested is null then now()+interval '5 minutes' else now() end
    where item_id=item.id and stream=job.stream and stream='activity' and last_success is null;
  update private.investment_queue set last_success=now(),last_error=null,failures=0,
    due=case when requested='history_check' then due else now() end
    where item_id=item.id and stream=job.stream;
  update private.sync_runs set finished_at=now(),status='succeeded',pages=(p_batch->>'pages')::integer,
    added=n_added,modified=n_modified,removed=n_removed where id=job.id;
end;
$$;

revoke all on function public.reserve_investment_link(uuid,text,text),public.queue_investment_webhook(text,text,text,boolean),
  public.claim_investment_sync(uuid,text),public.fail_investment_sync(uuid,text),public.complete_investment_sync(uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function public.reserve_investment_link(uuid,text,text),public.queue_investment_webhook(text,text,text,boolean),
  public.claim_investment_sync(uuid,text),public.fail_investment_sync(uuid,text),public.complete_investment_sync(uuid,jsonb,text)
  to service_role;
