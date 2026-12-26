-- Only the authenticated Edge Function can supply the owner/provider scope.
-- Use optimistic versions to avoid saving stale forms over newer decisions.
create function public.edit_connected_transaction(
  p_user uuid,p_provider text,p_id uuid,p_version timestamptz,p_action text,p_data jsonb
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  t public.transactions%rowtype;
  other public.transactions%rowtype;
  out_id uuid;
  in_id uuid;
  category uuid;
  flow text;
  ids uuid[];
begin
  perform 1 from public.profiles where user_id=p_user for update;
  select * into t from public.transactions where user_id=p_user and provider=p_provider and id=p_id
    and removed_at is null and superseded_by is null and updated_at=p_version;
  if not found then return false; end if;
  ids := array[t.id];
  if p_action='edit' then
    category := (p_data->>'category')::uuid;
    flow := p_data->>'flow';
    if category is not null and not exists(select 1 from public.categories where user_id=p_user and id=category)
      then return false; end if;
    if length(p_data->>'note')>2000 or length(p_data->>'merchant')>160
      or flow is null or flow not in ('auto','income','expense','transfer','investment','adjustment')
      or (t.transfer_group_id is not null and flow<>case when t.cashflow_source='manual' then t.cashflow_type else 'auto' end)
      then return false; end if;
    update public.transactions set merchant_name_override=nullif(trim(p_data->>'merchant'),''),
      note=nullif(trim(p_data->>'note'),''),
      category_id=category, category_source=case when category is not null then 'manual' end,
      cashflow_type=case when flow='auto' then cashflow_type else flow end,
      cashflow_source=case when flow='auto' then null else 'manual' end
    where id=t.id;
  elsif p_action in ('confirm','reject') then
    select * into other from public.transactions where id=(p_data->>'other')::uuid
      and user_id=p_user and provider=p_provider and removed_at is null and superseded_by is null
      and updated_at=(p_data->>'otherVersion')::timestamptz;
    if not found or t.pending or other.pending or t.account_id=other.account_id
      or t.amount_minor::numeric<>-other.amount_minor::numeric or t.currency_code<>other.currency_code
      or t.transfer_group_id is not null or other.transfer_group_id is not null
      or t.cashflow_source='manual' or other.cashflow_source='manual' then return false; end if;
    out_id := case when t.amount_minor<0 then t.id else other.id end;
    in_id := case when t.amount_minor<0 then other.id else t.id end;
    update public.transfer_candidates set rejected=p_action='reject' where user_id=p_user and provider=p_provider
      and outgoing_id=out_id and incoming_id=in_id and not rejected;
    if not found then return false; end if;
    if p_action='confirm' then
      update public.transactions set cashflow_type='transfer',cashflow_source='manual',transfer_group_id=out_id
        where id in (out_id,in_id);
    end if;
  elsif p_action='unlink' and t.transfer_group_id is not null then
    -- Keep both sides explicitly marked as transfers until the owner changes them.
    with changed as (
      update public.transactions set transfer_group_id=null,cashflow_source='manual',transfer_conflict=false
        where user_id=p_user and provider=p_provider and transfer_group_id=t.transfer_group_id
        returning id
    ) select array_agg(id) into ids from changed;
  else
    return false;
  end if;
  perform private.refresh_ledger(p_user,p_provider,ids);
  return true;
end;
$$;

create function public.edit_category_rule(
  p_user uuid,p_provider text,p_id uuid,p_version timestamptz,p_action text,p_data jsonb
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  account uuid;
  category uuid;
  kind text;
  term text;
  ids uuid[];
begin
  perform 1 from public.profiles where user_id=p_user for update;
  if p_action='delete_rule' then
    delete from public.category_rules where id=p_id and user_id=p_user and provider=p_provider and updated_at=p_version;
    if not found then return false; end if;
  elsif p_action='save_rule' then
    account := (p_data->>'account')::uuid;
    category := (p_data->>'category')::uuid;
    kind := p_data->>'kind';
    term := nullif(private.normal_text(p_data->>'term'),'');
    if account is not null and not exists(select 1 from public.accounts where id=account and user_id=p_user and provider=p_provider)
      then return false; end if;
    if not exists(select 1 from public.categories where user_id=p_user and id=category) then return false; end if;
    if p_id is null then
      insert into public.category_rules(user_id,provider,rule_type,match_value,account_id,category_id,priority,is_active)
        values(p_user,p_provider,kind,term,account,category,(p_data->>'priority')::integer,(p_data->>'active')::boolean);
    else
      update public.category_rules set rule_type=kind,match_value=term,account_id=account,category_id=category,
        priority=(p_data->>'priority')::integer,is_active=(p_data->>'active')::boolean
        where id=p_id and user_id=p_user and provider=p_provider and updated_at=p_version;
      if not found then return false; end if;
    end if;
  else
    return false;
  end if;
  -- Rule changes also apply to history. Only re-evaluate categories here.
  select array_agg(id) into ids from public.transactions where user_id=p_user and provider=p_provider
    and removed_at is null and superseded_by is null and category_source is distinct from 'manual';
  perform private.classify_transactions(p_user,p_provider,ids,true);
  return true;
end;
$$;

revoke all on function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb),
 public.edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb),
 public.edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb) to service_role;

-- Caller RLS applies to all joined tables. Project exact amounts as strings
-- and compute review status before paging, including on older transactions.
create view public.connected_ledger with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.account_id,coalesce(nullif(a.nickname,''),a.name) account,
   t.transaction_date as date,t.amount_minor::text amount,t.currency_code currency,t.pending,
   coalesce(t.merchant_name_override,t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') merchant,
   coalesce(t.merchant_name_clean,t.merchant_name_raw) original_merchant,
   t.description_raw description,t.merchant_name_override as override,t.note,
   t.category_id,c.name category,t.category_source,t.cashflow_type flow,t.cashflow_source,
   t.transfer_group_id,t.transfer_conflict,t.updated_at,
   t.transfer_conflict or t.cashflow_source in ('unclassified','possible_transfer','account_candidate')
     or (t.cashflow_type='expense' and c.category_key='uncategorized')
     or exists(select 1 from public.transfer_candidates r
        where not r.rejected and (r.outgoing_id=t.id or r.incoming_id=t.id)) as review
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 left join public.categories c on c.id=t.category_id
 where a.is_active and not a.is_hidden and t.removed_at is null and t.superseded_by is null;
revoke all on public.connected_ledger from public,anon,authenticated,service_role;
grant select on public.connected_ledger to authenticated;
