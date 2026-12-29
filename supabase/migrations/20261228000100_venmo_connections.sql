-- Preserve the existing per-institution unique indexes, including NULL for Chase.
-- The same slot now selects the product for a second Transactions institution.
alter table private.plaid_link_attempts rename column investment_target to institution_target;
alter table private.plaid_items rename column investment_target to institution_target;
alter table private.plaid_link_attempts drop constraint plaid_link_attempts_check,
  add column venmo_window bigint,
  add check (institution_target is null or
    (environment='production' and institution_target in ('ins_12','ins_11','ins_132083'))),
  add check ((institution_target is not distinct from 'ins_132083') = (venmo_window is not null));
-- A failed or abandoned browser session consumes this specific authorization too.
create unique index one_venmo_window on private.plaid_link_attempts(user_id,venmo_window)
  where venmo_window is not null;
alter table private.plaid_items drop constraint plaid_items_check,
  add check (case when environment='sandbox' then institution_target is null and product in ('transactions','investments')
    when institution_target is null or institution_target='ins_132083' then product='transactions'
    else product='investments' and institution_target in ('ins_12','ins_11') end);

create function private.venmo_available(p_user_id uuid,p_worker_url text)
returns boolean language sql stable set search_path='' as $$
  select exists(select from private.transaction_worker where environment='production' and worker_url=p_worker_url)
    and exists(select from private.linked_institutions where user_id=p_user_id and environment='production'
      and provider_institution_id='ins_56')
    and not exists(select from private.plaid_link_attempts where user_id=p_user_id and environment='production'
      and institution_target='ins_132083' and claimed_at is not null)
    and not exists(select from private.linked_institutions where user_id=p_user_id and environment='production'
      and provider_institution_id='ins_132083');
$$;
revoke all on function private.venmo_available(uuid,text) from public,anon,authenticated,service_role;

create function public.reserve_venmo_link(p_user_id uuid,p_environment text,p_worker_url text,p_window bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare attempt uuid;
begin
  if p_environment is distinct from 'production' or p_window is null
    or p_window<=extract(epoch from clock_timestamp()) or p_window>extract(epoch from now())+900
    or not private.venmo_available(p_user_id,p_worker_url) then return null; end if;
  attempt := public.create_plaid_link_attempt(p_user_id,now()+interval '1 minute',p_environment);
  update private.plaid_link_attempts set institution_target='ins_132083',venmo_window=p_window where id=attempt;
  insert into private.hosted_links(user_id,attempt_id,environment,product,institution)
    values(p_user_id,attempt,p_environment,'transactions','ins_132083');
  return jsonb_build_object('id',attempt);
exception when unique_violation then return null;
end;
$$;
revoke all on function public.reserve_venmo_link(uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.reserve_venmo_link(uuid,text,text,bigint) to service_role;

-- Only the existing owner with a discovered Chase Item can add a brokerage.
create or replace function private.available_investments(p_user_id uuid,p_worker_url text)
returns text[] language sql stable set search_path='' as $$
  select array(select target from unnest(array['ins_12','ins_11']) as t(target)
    where exists(select from private.transaction_worker where environment='production' and worker_url=p_worker_url)
    and exists(select from private.linked_institutions where user_id=p_user_id and environment='production'
      and provider_institution_id='ins_56')
    and not exists(select from private.plaid_link_attempts where user_id=p_user_id and environment='production'
      and institution_target=target and claimed_at is not null));
$$;
revoke all on function private.available_investments(uuid,text) from public,anon,authenticated,service_role;

create or replace function public.reserve_live_investment_link(p_user_id uuid,p_environment text,p_worker_url text,p_institution text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare attempt uuid;
begin
  if p_environment is distinct from 'production' or p_institution is null
    or not (p_institution=any(private.available_investments(p_user_id,p_worker_url))) then return null; end if;
  attempt := public.create_plaid_link_attempt(p_user_id,now()+interval '1 minute',p_environment);
  update private.plaid_link_attempts set institution_target=p_institution where id=attempt;
  insert into private.hosted_links(user_id,attempt_id,environment,product,institution)
    values(p_user_id,attempt,p_environment,'investments',p_institution);
  return jsonb_build_object('id',attempt);
exception when unique_violation then return null;
end;
$$;
revoke all on function public.reserve_live_investment_link(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_live_investment_link(uuid,text,text,text) to service_role;

create or replace function public.production_link_state(p_user_id uuid, p_worker_url text)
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
    and a.institution_target is null and a.environment='production' and a.claimed_at is not null
  left join private.plaid_items i on i.link_attempt_id=a.id;
$$;

create or replace function private.queue_chase_sync(p_user_id uuid)
returns void language sql set search_path = '' as $$
  update private.plaid_items set sync_requested='manual', sync_after=now(), sync_failures=0
  where product='transactions' and institution_target is null and user_id=p_user_id and environment='production' and discovered_at is not null;
$$;

create or replace function public.hosted_status(p_user_id uuid,p_environment text,p_worker_url text)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object(
    'configured',exists(select 1 from private.transaction_worker where environment=p_environment and worker_url=p_worker_url),
    'venmo_available',p_environment='production' and private.venmo_available(p_user_id,p_worker_url),
    'investment_targets',case when p_environment='production' then private.available_investments(p_user_id,p_worker_url) end,
    'available',p_environment='sandbox' or (public.production_link_state(p_user_id,p_worker_url)->>'available')::boolean,
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'attention',attention,
      'bank',case provider_institution_id when 'ins_12' then 'fidelity' when 'ins_11' then 'schwab' when 'ins_56' then 'chase'
        when 'ins_132083' then 'venmo' end) order by id)
      from private.linked_institutions where user_id=p_user_id and environment=p_environment),'[]'::jsonb),
    'latest',(select jsonb_build_object('id',attempt_id,'state',state,'update',target is not null)
      from private.hosted_links where user_id=p_user_id and environment=p_environment order by created_at desc limit 1)
  );
$$;

create or replace function public.begin_hosted_exchange(p_lease uuid,p_institution text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  h private.hosted_links%rowtype;
  result text;
begin
  select * into h from private.hosted_links where lease=p_lease and state='waiting' and target is null
    and next_check>now() for update;
  if not found then return false; end if;
  -- The reservation, never a client field or the selected bank alone, determines the authorized slot.
  if h.environment='production' and not exists(
    select from private.plaid_link_attempts a where a.id=h.attempt_id and a.user_id=h.user_id
      and a.environment=h.environment and p_institution=coalesce(a.institution_target,'ins_56')
      and a.institution_target is not distinct from h.institution
      and h.product=case when a.institution_target in ('ins_12','ins_11') then 'investments' else 'transactions' end
      and (a.venmo_window is null or a.venmo_window>extract(epoch from clock_timestamp()))
  ) then result:='wrong_bank';
  elsif exists(select 1 from private.linked_institutions where user_id=h.user_id
    and environment=h.environment and provider_institution_id=p_institution) then result:='duplicate';
  elsif public.claim_plaid_link_attempt(h.user_id,h.attempt_id,true,h.environment)->>'status'='exchange'
    then result:='exchanging';
  else result:='review'; end if;
  update private.hosted_links set state=result,institution=coalesce(h.institution,p_institution),encrypted_link=null,
    lease=case when result='exchanging' then p_lease end where attempt_id=h.attempt_id;
  return result='exchanging';
end;
$$;

create or replace function public.save_plaid_link_item(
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

  insert into private.plaid_items (user_id, link_attempt_id, plaid_item_id, access_token_ciphertext, environment,
    institution_target,product)
  select p_user_id,p_attempt_id,p_item_id,p_ciphertext,p_environment,institution_target,
    case when institution_target in ('ins_12','ins_11') then 'investments' else 'transactions' end
    from private.plaid_link_attempts where id=p_attempt_id
  on conflict (link_attempt_id) do nothing;
end;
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
    'window',(select venmo_window from private.plaid_link_attempts where id=h.attempt_id),
    'session_id',h.session_id,'outcome',h.outcome,'update',h.target is not null,'institution',coalesce(item.institution_target,h.institution),
    'item_id',item.plaid_item_id,'ciphertext',item.access_token_ciphertext);
end;
$$;

create or replace function private.apply_discovery(
  p_user_id uuid, p_attempt_id uuid, p_institution_id text, p_institution_name text, p_accounts jsonb, p_environment text,p_refresh boolean)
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
  if item.discovered_at is not null and not p_refresh then
    return;
  end if;

  if p_environment='production' and item.product='investments' then
    if p_institution_id is distinct from item.institution_target or coalesce(jsonb_array_length(p_accounts),0)=0
      or exists(select from jsonb_array_elements(p_accounts) a where a->>'type' is distinct from 'investment')
      or exists(select from jsonb_array_elements(p_accounts) x join public.accounts a
        on a.provider_account_id=x->>'provider_account_id' and a.provider=item.provider and a.user_id=item.user_id
        join private.plaid_item_accounts m on m.account_id=a.id where m.item_id<>item.id)
      then raise exception 'Expected investment accounts'; end if;
  elsif p_environment='production' and item.institution_target='ins_132083' then
    if p_institution_id is distinct from item.institution_target or item.product<>'transactions'
      or coalesce(jsonb_array_length(p_accounts),0)=0
      or exists(select from jsonb_array_elements(p_accounts) a where a->>'type' is distinct from 'depository')
      then raise exception 'Expected Venmo wallet accounts'; end if;
  elsif p_environment='production' and (p_institution_id is distinct from 'ins_56'
    or coalesce(jsonb_array_length(p_accounts),0)=0) then
    raise exception 'Expected Chase accounts';
  end if;

  -- Prevent either Transactions Item (including a later Chase repair) taking over another's account.
  if p_environment='production' and exists(
    select from jsonb_array_elements(p_accounts) x join public.accounts a
      on a.provider_account_id=x->>'provider_account_id' and a.provider=item.provider and a.user_id=item.user_id
      join private.plaid_item_accounts m on m.account_id=a.id where m.item_id<>item.id
  ) then raise exception 'Account belongs to another Item'; end if;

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
  select p_user_id, item.id, id from upserted_accounts on conflict (item_id,account_id) do nothing;

  update private.plaid_items set discovered_at = now() where id = item.id;
end;
$$;

-- Only presence counts for optional fields that are not retained by the ledger.
-- A successful page replay cannot double-count a run. Item deletion cascades to runs.
alter table private.sync_runs add column wallet_fields jsonb;

create or replace function public.claim_transaction_sync(p_ticket uuid, p_environment text default 'sandbox')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job private.sync_runs%rowtype;
  item private.plaid_items%rowtype;
begin
  update private.sync_runs set status = 'running', dispatch_token = null,
    lease_until = now() + interval '3 minutes'
    where stream='transactions' and dispatch_token = p_ticket and item_id in (select id from private.plaid_items where environment=p_environment and product='transactions')
       and status = 'queued' and lease_until > now()
    returning * into job;
  if not found then return null; end if;
  select * into strict item from private.plaid_items where id = job.item_id;
  return jsonb_build_object('run_id', job.id, 'user_id', item.user_id,
    'plaid_item_id', item.plaid_item_id, 'ciphertext', item.access_token_ciphertext,
    'wallet',item.institution_target is not distinct from 'ins_132083',
    'cursor', item.transactions_cursor, 'registered_webhook', item.registered_webhook);
end;
$$;

create or replace function public.complete_transaction_sync(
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
  if item.institution_target='ins_132083' then
    update private.sync_runs set wallet_fields=(
      select jsonb_build_object(
        'changes',count(*),
        'name',count(c->>'description_raw'),
        'merchant',count(c->>'merchant_name_raw'),
        'original_description',count(*) filter(where c->>'has_original'='true'),
        'counterparty_name',count(*) filter(where c->>'has_counterparty'='true'),
        'payer',count(*) filter(where c->>'has_payer'='true'),
        'payee',count(*) filter(where c->>'has_payee'='true'),
        'payment_reason',count(*) filter(where c->>'has_reason'='true')
      ) from jsonb_array_elements(p_changes) c where c->>'operation' in ('added','modified')
    ) where id=p_run_id;
  end if;
end;
$$;
