-- Existing Production attempts and Items keep the NULL (Chase) slot.
-- A claim survives a lost exchange response. One open session per owner
-- still serializes linking, including repairs.
alter table private.plaid_link_attempts add column investment_target text
  check (investment_target is null or (environment='production' and investment_target in ('ins_12','ins_11')));
alter table private.plaid_items drop constraint plaid_items_check,
  add column investment_target text,
  add check (case when environment='sandbox' then investment_target is null and product in ('transactions','investments')
    when investment_target is null then product='transactions'
    else product='investments' and investment_target in ('ins_12','ins_11') end);
alter table private.hosted_links drop constraint hosted_links_check,
  add check (product='transactions' or (product='investments' and
    (environment='sandbox' or (institution is not null and institution in ('ins_12','ins_11')))));

create unique index live_claim_per_institution on private.plaid_link_attempts(user_id,investment_target)
  nulls not distinct where environment='production' and claimed_at is not null;
create unique index live_item_per_institution on private.plaid_items(user_id,investment_target)
  nulls not distinct where environment='production';
drop index private.one_live_claim;
drop index private.one_live_item;

-- Only the existing owner with a discovered Chase Item can add a brokerage.
create function private.available_investments(p_user_id uuid,p_worker_url text)
returns text[] language sql stable set search_path='' as $$
  select array(select target from unnest(array['ins_12','ins_11']) as t(target)
    where exists(select from private.transaction_worker where environment='production' and worker_url=p_worker_url)
    and exists(select from private.linked_institutions where user_id=p_user_id and environment='production'
      and provider_institution_id='ins_56')
    and not exists(select from private.plaid_link_attempts where user_id=p_user_id and environment='production'
      and investment_target=target and claimed_at is not null));
$$;
revoke all on function private.available_investments(uuid,text) from public,anon,authenticated,service_role;

create function public.reserve_live_investment_link(p_user_id uuid,p_environment text,p_worker_url text,p_institution text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare attempt uuid;
begin
  if p_environment is distinct from 'production' or p_institution is null
    or not (p_institution=any(private.available_investments(p_user_id,p_worker_url))) then return null; end if;
  attempt := public.create_plaid_link_attempt(p_user_id,now()+interval '1 minute',p_environment);
  update private.plaid_link_attempts set investment_target=p_institution where id=attempt;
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
    and a.investment_target is null and a.environment='production' and a.claimed_at is not null
  left join private.plaid_items i on i.link_attempt_id=a.id;
$$;

create or replace function private.queue_chase_sync(p_user_id uuid)
returns void language sql set search_path = '' as $$
  update private.plaid_items set sync_requested='manual', sync_after=now(), sync_failures=0
  where product='transactions' and user_id=p_user_id and environment='production' and discovered_at is not null;
$$;

create or replace function public.hosted_status(p_user_id uuid,p_environment text,p_worker_url text)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object(
    'configured',exists(select 1 from private.transaction_worker where environment=p_environment and worker_url=p_worker_url),
    'investment_targets',case when p_environment='production' then private.available_investments(p_user_id,p_worker_url) end,
    'available',p_environment='sandbox' or (public.production_link_state(p_user_id,p_worker_url)->>'available')::boolean,
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'attention',attention,
      'bank',case provider_institution_id when 'ins_12' then 'fidelity' when 'ins_11' then 'schwab' when 'ins_56' then 'chase' end) order by id)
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
  if h.environment='production' and p_institution is distinct from
    (case when h.product='investments' then h.institution else 'ins_56' end) then result:='wrong_bank';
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
    investment_target,product)
  select p_user_id,p_attempt_id,p_item_id,p_ciphertext,p_environment,investment_target,
    case when investment_target is null then 'transactions' else 'investments' end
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
    'session_id',h.session_id,'outcome',h.outcome,'update',h.target is not null,'institution',coalesce(item.investment_target,h.institution),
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
    if p_institution_id is distinct from item.investment_target or coalesce(jsonb_array_length(p_accounts),0)=0
      or exists(select from jsonb_array_elements(p_accounts) a where a->>'type' is distinct from 'investment')
      or exists(select from jsonb_array_elements(p_accounts) x join public.accounts a
        on a.provider_account_id=x->>'provider_account_id' and a.provider=item.provider and a.user_id=item.user_id
        join private.plaid_item_accounts m on m.account_id=a.id where m.item_id<>item.id)
      then raise exception 'Expected investment accounts'; end if;
  elsif p_environment='production' and (p_institution_id is distinct from 'ins_56'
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
  select p_user_id, item.id, id from upserted_accounts on conflict (item_id,account_id) do nothing;

  update private.plaid_items set discovered_at = now() where id = item.id;
end;
$$;
