-- Bound the cost of checking the pending-to-posted self-reference during a purge.
create index transactions_superseded_idx on public.transactions(user_id,provider,superseded_by)
  where superseded_by is not null;

-- One short-lived export per owner/environment. Only the authenticated Edge
-- function can start/read/release a snapshot. No client storage bucket.
create table private.exports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  environment text not null check (environment in ('sandbox','production')),
  created_at timestamptz not null default now(),
  unique (user_id,environment)
);
create table private.export_rows (
  export_id uuid not null references private.exports on delete cascade,
  ordinal bigint generated always as identity,
  dataset text not null,
  data jsonb not null,
  primary key (export_id,ordinal)
);
revoke all on private.exports, private.export_rows from public,anon,authenticated,service_role;

create function public.finance_export(p_user uuid,p_environment text,p_action text,
  p_id uuid default null,p_after bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  src text := case p_environment when 'production' then 'plaid' when 'sandbox' then 'plaid_sandbox' end;
  job private.exports%rowtype;
  page jsonb;
begin
  if src is null then return null; end if;
  if p_action in ('page','release') then
    select * into job from private.exports where id=p_id and user_id=p_user and environment=p_environment
      and created_at>now()-interval '15 minutes' for share;
    if not found then return null; end if;
    if p_action='release' then
      delete from private.exports where id=p_id;
      return 'true'::jsonb;
    end if;
    select coalesce(jsonb_agg(to_jsonb(r) order by r.ordinal::bigint),'[]') into page from (
      select ordinal::text as ordinal,dataset,data from private.export_rows
      where export_id=p_id and ordinal>p_after order by export_rows.ordinal limit 200
    ) r;
    return page;
  end if;
  if p_action is null or p_action not in ('json','csv') then return null; end if;
  perform 1 from public.profiles where user_id=p_user for update;
  if not found then return null; end if;
  delete from private.exports where user_id=p_user and environment=p_environment;
  insert into private.exports(user_id,environment) values (p_user,p_environment) returning * into job;
  if p_action='csv' then
    insert into private.export_rows(export_id,dataset,data)
      select job.id,'transactions',to_jsonb(r) from (
        select id,date,account,merchant,amount,currency,category,flow,pending,excluded_from_budget,note
        from public.connected_ledger where user_id=p_user and provider=src order by date,id
      ) r;
  else
    -- All datasets share one statement snapshot. List every column explicitly
    -- so future columns never become exportable by default.
    insert into private.export_rows(export_id,dataset,data)
    select job.id,s.dataset,s.data from (
    select 'profiles',to_jsonb(r) from (
      select display_name,timezone,currency_code
      from public.profiles where user_id=p_user
    ) r
    union all
    select 'categories',to_jsonb(r) from (
      select id,category_key,name
      from public.categories where user_id=p_user
    ) r
    union all
    select 'institutions',to_jsonb(r) from (
      select id,name,logo_url,primary_color
      from public.institutions where user_id=p_user and provider=src
    ) r
    union all
    select 'accounts',to_jsonb(r) from (
      select id,institution_id,name,official_name,nickname,type,subtype,current_balance_minor::text,
        available_balance_minor::text,currency_code,is_hidden,is_active,balance_as_of,
        balance_observed_at
      from public.accounts where user_id=p_user and provider=src
    ) r
    union all
    select 'category_rules',to_jsonb(r) from (
      select id,rule_type,match_value,account_id,category_id,priority,is_active,
        created_at,updated_at
      from public.category_rules where user_id=p_user and provider=src
    ) r
    union all
    select 'transactions',to_jsonb(r) from (
      select id,account_id,transaction_date,authorized_at,posted_at,merchant_name_raw,
        merchant_name_clean,merchant_name_override,description_raw,amount_minor::text,
        currency_code,pending,category_id,category_source,category_rule_id,
        cashflow_type,cashflow_source,is_transfer,transfer_group_id,transfer_conflict,
        superseded_by,note,excluded_from_budget,removed_at,created_at,updated_at
      from public.transactions where user_id=p_user and provider=src
    ) r
    union all
    select 'transfer_candidates',to_jsonb(r) from (
      select outgoing_id,incoming_id,rejected
      from public.transfer_candidates where user_id=p_user and provider=src
    ) r
    union all
    select 'budgets',to_jsonb(r) from (
      select id,month,currency_code,created_at,updated_at
      from public.budgets where user_id=p_user and provider=src
    ) r
    union all
    select 'budget_lines',to_jsonb(r) from (
      select id,budget_id,category_id,section,target_minor::text,sort_order
      from public.budget_lines where user_id=p_user and budget_id in (
        select id from public.budgets where user_id=p_user and provider=src)
    ) r
    union all
    select 'monthly_summaries',to_jsonb(r) from (
      select month,currency_code,income_minor::text,expense_minor::text,pending_expense_minor::text,
        saved_minor::text,savings_rate_bps::text,updated_at
      from public.monthly_summaries where user_id=p_user and provider=src
    ) r
    union all
    select 'monthly_category_summaries',to_jsonb(r) from (
      select month,currency_code,category_id,posted_spend_minor::text,pending_spend_minor::text,
        transaction_count::text,updated_at
      from public.monthly_category_summaries where user_id=p_user and provider=src
    ) r
    union all
    select 'balance_snapshots',to_jsonb(r) from (
      select id,account_id,snapshot_date,balance_minor::text,currency_code,source_updated_at,
        observed_at,created_at,updated_at
      from public.balance_snapshots where user_id=p_user and provider=src
    ) r
    union all
    select 'securities',to_jsonb(r) from (
      select id,name,ticker_symbol,type,subtype,is_cash_equivalent,currency_code,
        close_price::text,close_price_as_of,created_at,updated_at
      from public.securities where user_id=p_user and provider=src
    ) r
    union all
    select 'holdings',to_jsonb(r) from (
      select id,account_id,security_id,quantity::text,institution_price::text,institution_value_minor::text,
        cost_basis_minor::text,currency_code,price_as_of,updated_at
      from public.holdings where user_id=p_user and provider=src
    ) r
    union all
    select 'investment_transactions',to_jsonb(r) from (
      select id,account_id,security_id,transaction_date,activity_type,activity_subtype,
        description,quantity::text,price::text,amount_minor::text,fees_minor::text,
        currency_code,removed_at,created_at,updated_at
      from public.investment_transactions where user_id=p_user and provider=src
    ) r
    union all
    select 'recurring_streams',to_jsonb(r) from (
      select id,account_id,currency_code,flow,match_key,detected_name,name_override,
        status,detected_frequency,frequency_override,anchor_date,override_anchor,
        expected_amount_minor::text,first_observed_date,last_observed_date,
        next_expected_date,next_step,occurrence_count,created_at,updated_at
      from public.recurring_streams where user_id=p_user and provider=src
    ) r
    union all
    select 'recurring_stream_transactions',to_jsonb(r) from (
      select transaction_id,stream_id,matched_date,matched_amount_minor::text,is_excluded
      from public.recurring_stream_transactions where user_id=p_user and provider=src
    ) r
    ) as s(dataset,data);
  end if;
  return jsonb_build_object('id',job.id,'created',job.created_at,
    'count',(select count(*) from private.export_rows where export_id=job.id));
end;
$$;
revoke all on function public.finance_export(uuid,text,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.finance_export(uuid,text,text,uuid,bigint) to service_role;

-- A preview is bound to a fresh Auth session and the exact set of Items.
-- Only a confirmed request freezes writes. Never retry an uncertain removal.
create table private.finance_deletions (
  user_id uuid not null references auth.users on delete cascade,
  environment text not null check (environment in ('sandbox','production')),
  primary key(user_id,environment),
  request_id uuid not null default gen_random_uuid(),
  session_id uuid not null,
  items uuid[] not null,
  started_at timestamptz,
  removing uuid,
  revoked uuid[] not null default '{}'
);
revoke all on private.finance_deletions from public,anon,authenticated,service_role;
select cron.schedule('expire-finance-exports','*/5 * * * *',$$
  delete from private.exports where created_at <= now() - interval '15 minutes';
  delete from private.finance_deletions d where started_at is null and not exists (
    select from auth.sessions s where s.id=d.session_id and s.user_id=d.user_id
      and s.created_at>=now()-interval '10 minutes'
  );
$$);

create function private.can_edit_finance(p_user uuid,p_provider text)
returns boolean language plpgsql set search_path='' as $$
begin
  perform 1 from public.profiles where user_id=p_user for update;
  return found and not exists(select from private.finance_deletions where user_id=p_user
    and environment=case p_provider when 'plaid' then 'production' when 'plaid_sandbox' then 'sandbox' end
    and started_at is not null);
end;
$$;
revoke all on function private.can_edit_finance(uuid,text) from public,anon,authenticated,service_role;

create function private.guard_new_attempt() returns trigger language plpgsql set search_path='' as $$
begin
  if not private.can_edit_finance(new.user_id,case new.environment when 'production' then 'plaid' else 'plaid_sandbox' end)
    then raise exception 'Connection unavailable'; end if;
  return new;
end;
$$;
revoke all on function private.guard_new_attempt() from public,anon,authenticated,service_role;
create trigger guard_new_attempt before insert on private.plaid_link_attempts
  for each row execute function private.guard_new_attempt();

-- Preserve the existing edit implementations, checking the deletion barrier
-- under the same profile lock as the edit, including deletes of entire plans.
alter function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) rename to before_delete_edit_connected_transaction;
alter function public.before_delete_edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) set schema private;
revoke all on function private.before_delete_edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated,service_role;
create function public.edit_connected_transaction(p_user uuid,p_provider text,
  p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  return private.before_delete_edit_connected_transaction($1,$2,$3,$4,$5,$6);
end;
$$;
revoke all on function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) to service_role;

alter function public.edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) rename to before_delete_edit_category_rule;
alter function public.before_delete_edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) set schema private;
revoke all on function private.before_delete_edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated,service_role;
create function public.edit_category_rule(p_user uuid,p_provider text,
  p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  return private.before_delete_edit_category_rule($1,$2,$3,$4,$5,$6);
end;
$$;
revoke all on function public.edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) to service_role;

alter function public.edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) rename to before_delete_edit_recurring;
alter function public.before_delete_edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) set schema private;
revoke all on function private.before_delete_edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated,service_role;
create function public.edit_recurring(p_user uuid,p_provider text,
  p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  return private.before_delete_edit_recurring($1,$2,$3,$4,$5,$6);
end;
$$;
revoke all on function public.edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) to service_role;

alter function public.edit_budget(uuid,text,date,text,timestamptz,text,jsonb) rename to before_delete_edit_budget;
alter function public.before_delete_edit_budget(uuid,text,date,text,timestamptz,text,jsonb) set schema private;
revoke all on function private.before_delete_edit_budget(uuid,text,date,text,timestamptz,text,jsonb) from public,anon,authenticated,service_role;
create function public.edit_budget(p_user uuid,p_provider text,
  p_month date,p_currency text,p_version timestamptz,p_action text,p_lines jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  return private.before_delete_edit_budget($1,$2,$3,$4,$5,$6,$7);
end;
$$;
revoke all on function public.edit_budget(uuid,text,date,text,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_budget(uuid,text,date,text,timestamptz,text,jsonb) to service_role;

create function public.finance_delete(p_user uuid,p_environment text,p_session uuid,p_action text,
  p_request uuid default null,p_removed uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  src text := case p_environment when 'production' then 'plaid' when 'sandbox' then 'plaid_sandbox' end;
  job private.finance_deletions%rowtype;
  ids uuid[];
  target private.plaid_items%rowtype;
begin
  if src is null or not exists (select from private.transaction_worker where environment=p_environment)
    then return null; end if;
  perform 1 from public.profiles where user_id=p_user for update;
  if not found then return null; end if;
  select * into job from private.finance_deletions where user_id=p_user and environment=p_environment for update;

  -- Record a definite provider success even if authentication aged out during the call.
  if p_action='ack' then
    update private.finance_deletions set revoked=array_append(revoked,p_removed),removing=null
      where user_id=p_user and environment=p_environment and request_id=p_request
        and session_id=p_session and removing=p_removed;
    return to_jsonb(found);
  end if;
  if not exists(select from auth.sessions where id=p_session and user_id=p_user
      and created_at>=now()-interval '10 minutes' and (not_after is null or not_after>now()))
    then return '{"state":"reauth"}'::jsonb; end if;
  if job.removing is not null then return '{"state":"review"}'::jsonb; end if;
  perform 1 from private.plaid_items where user_id=p_user and environment=p_environment order by id for update;
  ids := array(select id from private.plaid_items where user_id=p_user and environment=p_environment order by id);
  if exists(select from private.hosted_links where user_id=p_user and environment=p_environment
      and state in ('creating','waiting','exchanging','discovering','review'))
    or exists(select from private.plaid_link_attempts a where a.user_id=p_user and a.environment=p_environment
      and a.claimed_at is not null and not exists(select from private.plaid_items i where i.link_attempt_id=a.id))
    then return '{"state":"link"}'::jsonb; end if;

  if p_action='preview' then
    insert into private.finance_deletions(user_id,environment,session_id,items)
      values(p_user,p_environment,p_session,ids)
      on conflict(user_id,environment) do update set session_id=p_session,request_id=gen_random_uuid(),items=ids
      returning * into job;
    return jsonb_build_object('state','ready','request',job.request_id,'resuming',job.started_at is not null,
      'items',cardinality(ids),'institutions',array(select name from public.institutions
        where user_id=p_user and provider=src order by name),
      'accounts',(select count(*) from public.accounts where user_id=p_user and provider=src),
      'transactions',(select count(*) from public.transactions where user_id=p_user and provider=src));
  end if;
  if p_action is distinct from 'confirm' or job.request_id is null or job.request_id is distinct from p_request
    or job.session_id is distinct from p_session or ids<>job.items then return null; end if;

  -- Refuse an active lease. Expired tickets cannot be used after this point.
  if exists(select from private.sync_runs where item_id=any(ids) and finished_at is null
      and lease_until>now()) then return '{"state":"busy"}'::jsonb; end if;
  delete from private.sync_runs where item_id=any(ids) and finished_at is null;
  update private.finance_deletions set started_at=coalesce(started_at,now())
    where user_id=p_user and environment=p_environment;
  -- Both dispatchers, reconciliation and repair require a discovered Item.
  update private.plaid_items set discovered_at=null,sync_requested=null where id=any(ids);
  delete from private.investment_queue where item_id=any(ids);
  select * into target from private.plaid_items where id=any(ids) and not(id=any(job.revoked)) order by id limit 1;
  if found then
    update private.finance_deletions set removing=target.id where user_id=p_user and environment=p_environment;
    return jsonb_build_object('state','remove','id',target.id,'item',target.plaid_item_id,
      'ciphertext',target.access_token_ciphertext);
  end if;

  -- Revoke first, then purge in a single transaction. Removing attempts
  -- cascades to Hosted Link, encrypted Items, account mappings and run logs.
  delete from private.exports where user_id=p_user and environment=p_environment;
  delete from private.plaid_link_attempts where user_id=p_user and environment=p_environment;
  delete from public.recurring_streams where user_id=p_user and provider=src;
  delete from public.transactions where user_id=p_user and provider=src;
  delete from public.category_rules where user_id=p_user and provider=src;
  delete from public.budgets where user_id=p_user and provider=src;
  delete from public.monthly_summaries where user_id=p_user and provider=src;
  delete from public.balance_snapshots where user_id=p_user and provider=src;
  delete from public.holdings where user_id=p_user and provider=src;
  delete from public.investment_transactions where user_id=p_user and provider=src;
  delete from public.securities where user_id=p_user and provider=src;
  delete from public.accounts where user_id=p_user and provider=src;
  delete from public.institutions where user_id=p_user and provider=src;
  delete from private.finance_deletions where user_id=p_user and environment=p_environment;
  return '{"state":"deleted"}'::jsonb;
end;
$$;
revoke all on function public.finance_delete(uuid,text,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.finance_delete(uuid,text,uuid,text,uuid,uuid) to service_role;
