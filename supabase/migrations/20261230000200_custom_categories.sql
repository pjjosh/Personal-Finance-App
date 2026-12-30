-- Categories are shared across an owner's environments. Keys and IDs never
-- change. Archived names stay reserved, including in concurrent requests.
alter table public.categories
  add column archived_at timestamptz,
  -- Closed archive periods keep a later provider replay from filling the gap.
  add column paused_imports tstzmultirange not null default '{}',
  add column updated_at timestamptz not null default now(),
  add constraint category_name_length check (char_length(name) between 1 and 60 and name !~ '[[:cntrl:]]'),
  add constraint category_system_active check (category_key not in ('income','uncategorized') or archived_at is null);
create unique index category_owner_name on public.categories
  (user_id, lower(btrim(regexp_replace(normalize(name),'[[:space:]]+',' ','g'))));
-- Auth provisioning and owner actions run under restricted definer functions.
revoke insert,update,delete on public.categories from service_role;
create trigger categories_version before update on public.categories
  for each row execute function private.ledger_version();

-- Idempotent provisioning preserves renamed defaults.
create or replace function private.provision_user(owner_id uuid)
returns void
language sql
set search_path = ''
as $$
  insert into public.profiles (user_id)
  values (owner_id)
  on conflict (user_id) do nothing;

  insert into public.categories (user_id, category_key, name)
  select owner_id, defaults.category_key, defaults.name
  from (values
    ('uncategorized', 'Uncategorized'),
    ('income', 'Income'),
    ('housing', 'Housing'),
    ('utilities', 'Utilities'),
    ('groceries', 'Groceries'),
    ('dining', 'Dining'),
    ('transportation', 'Transportation'),
    ('shopping', 'Shopping'),
    ('health', 'Health'),
    ('entertainment', 'Entertainment'),
    ('subscriptions_software', 'Subscriptions & Software'),
    ('travel', 'Travel')
  ) as defaults (category_key, name)
  on conflict (user_id, category_key) do nothing;
$$;

insert into public.categories(user_id,category_key,name)
  select user_id,'subscriptions_software','Subscriptions & Software' from public.profiles
  on conflict(user_id,category_key) do nothing;

create function public.manage_category(p_user uuid,p_provider text,p_id uuid,p_version timestamptz,
  p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item public.categories%rowtype;
  label text;
begin
  if p_provider is null or p_provider not in ('plaid','plaid_sandbox')
    or p_action is null or p_action not in ('create_category','rename_category','archive_category','restore_category')
    or jsonb_typeof(p_data) is distinct from 'object'
    or not private.can_edit_finance(p_user,p_provider)
    or exists(select from private.finance_deletions where user_id=p_user and started_at is not null)
    then return null; end if;
  if p_action in ('create_category','rename_category') then
    if jsonb_typeof(p_data->'name') is distinct from 'string' or p_data-'name'<>'{}'::jsonb
      or p_data->>'name' ~ '[[:cntrl:]]' then return null; end if;
    label:=btrim(regexp_replace(normalize(p_data->>'name'),'[[:space:]]+',' ','g'));
    if length(label) not between 1 and 60 then return null; end if;
  elsif p_data<>'{}'::jsonb then return null;
  end if;
  if p_action='create_category' then
    if p_id is not null or p_version is not null then return null; end if;
    insert into public.categories(user_id,category_key,name)
      values(p_user,'custom_'||replace(gen_random_uuid()::text,'-',''),label) returning * into item;
  else
    update public.categories set name=coalesce(label,name),
      paused_imports=case when p_action='restore_category'
        then paused_imports + tstzmultirange(tstzrange(archived_at,clock_timestamp(),'[)'))
        else paused_imports end,
      archived_at=case when p_action='archive_category' then clock_timestamp() end
      where user_id=p_user and id=p_id and updated_at=p_version
        and category_key not in ('income','uncategorized')
        and ((archived_at is not null)=(p_action='restore_category'))
      returning * into item;
    if not found then return null; end if;
  end if;
  return jsonb_build_object('id',item.id,'name',item.name);
exception when unique_violation then return jsonb_build_object('duplicate',true);
end;
$$;
revoke all on function public.manage_category(uuid,text,uuid,timestamptz,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.manage_category(uuid,text,uuid,timestamptz,text,jsonb) to service_role;

-- An archive pauses both fields of a targeted rule on new imports. Replaying
-- an older transaction must still resolve the same rule and provider mapping.
create or replace function private.matches_rule(r public.category_rules,t public.transactions,channel text) returns boolean
language sql stable set search_path='' as $$
  select r.user_id=t.user_id and r.provider=t.provider
    and (r.category_id is null or exists(select from public.categories c
      where c.id=r.category_id and c.user_id=t.user_id and (c.archived_at is null or t.created_at<c.archived_at)
        -- An explicit, previewed rule edit after restoration can include these rows.
        and (r.updated_at>t.created_at or not (c.paused_imports @> t.created_at))))
    and (r.applies_from is null or t.created_at>=r.applies_from)
    and (r.payment_channel is null or r.payment_channel=coalesce(channel,'other'))
    and (r.direction is null or (r.direction='incoming' and t.amount_minor>0) or (r.direction='outgoing' and t.amount_minor<0))
    and (r.account_id is null or t.account_id=r.account_id)
    and (r.amount_minor is null or (r.amount_minor=abs(t.amount_minor::numeric)::text and r.currency_code=t.currency_code))
    and case r.rule_type
      when 'merchant_exact' then private.normal_text(coalesce(t.merchant_name_clean,t.merchant_name_raw))=r.match_value
      when 'merchant_contains' then strpos(private.normal_text(coalesce(t.merchant_name_clean,t.merchant_name_raw)),r.match_value)>0
      when 'description_contains' then strpos(private.normal_text(t.description_raw),r.match_value)>0
      when 'account' then t.account_id=r.account_id
      else false end
$$;

create or replace function private.classify_transactions(p_user uuid,p_provider text,p_ids uuid[],categories_only boolean default false)
returns void language sql set search_path='' as $$
  with scope as materialized (
    select exists(select from public.institutions where user_id=p_user and provider=p_provider
      and provider_institution_id='ins_132083') wallet_connected
  ), resolved as (
    select t.id, r.id rule_id, coalesce(r.category_id,c.id,fallback.id) category_id,
      case when r.id is not null then 'rule' when c.id is not null then 'provider' else 'fallback' end category_source,
      ch.channel,private.has_payment_decision(t.id) held,
      case when ch.channel is not null then 'adjustment' else s.flow end as flow,
      case when ch.channel is not null and private.payment_reversal(t) then 'payment_reversal'
        when ch.channel='venmo' then 'wallet_review' when ch.channel='zelle' then 'zelle_review'
        when ch.channel='zelle_conflict' then 'zelle_conflict' else s.evidence end as evidence
    from public.transactions t
    join public.accounts a on a.id=t.account_id
    left join public.institutions b on b.id=a.institution_id and b.user_id=t.user_id and b.provider=t.provider
    cross join scope
    cross join lateral (select coalesce(private.payment_channel(b.provider_institution_id,t.description_raw,t.amount_minor),
      case when t.payment_channel in ('zelle','zelle_conflict') then 'zelle_conflict' end) as channel) ch
    cross join lateral private.ledger_signals(t,a.type,
      case when scope.wallet_connected then b.provider_institution_id end) s
    join public.categories fallback on fallback.user_id=t.user_id and fallback.category_key='uncategorized'
    left join public.categories c on c.user_id=t.user_id and c.category_key=s.category_key and ch.channel is null
      and (c.archived_at is null or t.created_at<c.archived_at)
      and not (c.paused_imports @> t.created_at)
    left join lateral (
      select cr.id,cr.category_id from public.category_rules cr
      where cr.user_id=t.user_id and cr.provider=t.provider and cr.is_active
        and not cr.payment_rule and private.matches_rule(cr,t,ch.channel)
      order by cr.priority, cr.created_at, cr.id limit 1
    ) r on true
    where t.user_id=p_user and t.provider=p_provider and t.id=any(p_ids)
      and t.removed_at is null and t.superseded_by is null
  ), classified as (
    select x.*, x.held and t.cashflow_source='rule' and t.cashflow_type='expense' and t.amount_minor<0
      and x.evidence in ('provider','unclassified','wallet_review','zelle_review')
      and not private.payment_reversal(t) keep_expense
    from resolved x join public.transactions t using(id)
  )
  update public.transactions t set
    payment_channel=case when categories_only then t.payment_channel else x.channel end,
    category_id=case when t.category_source='manual' then t.category_id when x.held and t.category_source='rule' then t.category_id else x.category_id end,
    category_source=case when t.category_source='manual' then 'manual' when x.held and t.category_source='rule' then t.category_source else x.category_source end,
    category_rule_id=case when t.category_source='manual' then null when x.held and t.category_source='rule' then t.category_rule_id else x.rule_id end,
    cashflow_type=case when categories_only or x.keep_expense or t.cashflow_source='manual' then t.cashflow_type else x.flow end,
    cashflow_source=case when categories_only or x.keep_expense or t.cashflow_source='manual' then t.cashflow_source else x.evidence end,
    cashflow_rule_id=case when categories_only or x.keep_expense then t.cashflow_rule_id end,
    transfer_group_id=case when categories_only or t.cashflow_source='manual' then t.transfer_group_id end
  from classified x where t.id=x.id
$$;

create or replace function private.payment_rule_changes(p_user uuid,p_provider text,p_ids uuid[])
returns table(id uuid,account_id uuid,version timestamptz,day date,label text,amount text,currency text,
  old_category uuid,new_category uuid,new_category_source text,new_rule uuid,
  old_flow text,new_flow text,new_source text,new_flow_rule uuid)
language sql stable set search_path='' as $$
  with eligible as materialized (
    select t as movement, t.id, t.payment_channel channel,
      case when t.payment_channel is null then s.flow else 'adjustment' end base_flow,
      case t.payment_channel when 'venmo' then 'wallet_review' when 'zelle' then 'zelle_review' else s.evidence end base_source,
      coalesce(k.id,f.id) base_category,case when k.id is null then 'fallback' else 'provider' end base_category_source
    from public.transactions t
    join public.accounts a on a.id=t.account_id and a.user_id=t.user_id and a.provider=t.provider
    join public.categories f on f.user_id=t.user_id and f.category_key='uncategorized'
    cross join lateral private.plaid_signals(t,a.type) s
    left join public.categories k on k.user_id=t.user_id and k.category_key=s.category_key and t.payment_channel is null
      and (k.archived_at is null or t.created_at<k.archived_at)
      and not (k.paused_imports @> t.created_at)
    where t.user_id=p_user and t.provider=p_provider and t.id=any(p_ids)
      and not t.pending and t.removed_at is null and t.superseded_by is null and t.amount_minor<>0
      and a.is_active and not a.is_hidden and a.type<>'investment' and not t.excluded_from_budget
      and t.transfer_group_id is null and not t.transfer_conflict and not private.payment_reversal(t)
      and (t.payment_channel is null or t.payment_channel in ('zelle','venmo'))
      and t.cashflow_source in ('wallet_review','zelle_review','provider','unclassified','rule','manual')
      and (t.cashflow_source<>'manual' or t.cashflow_type in ('income','expense'))
      and s.evidence not in ('other','refund','investment','card_payment','account_transfer')
      and (t.payment_channel is not null or s.evidence not in ('account_candidate','possible_transfer'))
      and not private.has_payment_decision(t.id)
      and not exists(select from public.transfer_candidates c where not c.rejected and t.id in (c.outgoing_id,c.incoming_id))
  ), winners as (
    select e.*,r.cat,r.cat_rule,r.flow,r.flow_rule
    from eligible e cross join lateral (
      select (array_agg(cr.category_id order by cr.priority,cr.created_at,cr.id)
        filter(where cr.category_id is not null))[1] cat,
        (array_agg(cr.id order by cr.priority,cr.created_at,cr.id)
        filter(where cr.category_id is not null))[1] cat_rule,
        (array_agg(cr.assign_flow order by cr.priority,cr.created_at,cr.id)
        filter(where cr.assign_flow is not null))[1] flow,
        (array_agg(cr.id order by cr.priority,cr.created_at,cr.id)
        filter(where cr.assign_flow is not null))[1] flow_rule
      from public.category_rules cr where cr.user_id=p_user and cr.provider=p_provider and cr.is_active
        and private.matches_rule(cr,e.movement,e.channel)
    ) r
  ), projected as (
    select t.id,t.account_id,t.updated_at,t.transaction_date,
      coalesce(case when t.payment_channel is not null then t.description_raw end,
        t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') label,
      t.amount_minor::text amount,t.currency_code,t.category_id,
      case when t.category_source='manual' then t.category_id else coalesce(w.cat,w.base_category) end category,
      case when t.category_source='manual' then 'manual' when w.cat is not null then 'rule' else w.base_category_source end category_source,
      case when t.category_source is distinct from 'manual' then w.cat_rule end rule_id,
      t.cashflow_type,
      case when t.cashflow_source='manual' then t.cashflow_type else coalesce(w.flow,w.base_flow) end flow,
      case when t.cashflow_source='manual' then 'manual' when w.flow is not null then 'rule' else w.base_source end source,
      case when t.cashflow_source<>'manual' then w.flow_rule end flow_rule,
      t.category_source prior_category_source,t.category_rule_id,t.cashflow_source,t.cashflow_rule_id
    from winners w join public.transactions t on t.id=w.id
  )
  select id,account_id,updated_at,transaction_date,label,amount,currency_code,category_id,category,
    category_source,rule_id,cashflow_type,flow,source,flow_rule
  from projected where (category_id,prior_category_source,category_rule_id,cashflow_type,cashflow_source,cashflow_rule_id)
    is distinct from (category,category_source,rule_id,flow,source,flow_rule)
$$;

-- Aggregate the complete protected projection, not the ten examples. Only
-- eligible posted, included, unsplit movements reach this projection.
create or replace function public.manage_payment_rule(p_user uuid,p_provider text,p_id uuid,p_version timestamptz,
  p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  previous public.category_rules%rowtype;
  draft public.category_rules%rowtype;
  scope_ids uuid[];
  changed_accounts uuid[];
  acct uuid;
  stamp text;
  report jsonb;
  preview boolean:=p_action='preview_rule';
  removing boolean:=p_action='delete_rule' or (p_action='preview_rule' and coalesce(p_data->'remove'='true'::jsonb,false));
  history boolean:=coalesce(p_data->'history'='true'::jsonb,false);
begin
  if p_provider is null or p_provider not in ('plaid','plaid_sandbox')
    or p_action is null or p_action not in ('preview_rule','save_rule','delete_rule')
    or jsonb_typeof(p_data) is distinct from 'object'
    or not private.can_edit_finance(p_user,p_provider) then return null; end if;
  if p_id is not null then
    select * into previous from public.category_rules where user_id=p_user and provider=p_provider
      and id=p_id and updated_at=p_version;
    if not found then return null; end if;
  elsif p_version is not null or removing then return null;
  end if;

  if not removing then
    draft.rule_type:=p_data->>'kind';
    draft.match_value:=nullif(private.normal_text(p_data->>'term'),'');
    draft.account_id:=(p_data->>'account')::uuid;
    draft.category_id:=(p_data->>'category')::uuid;
    draft.assign_flow:=p_data->>'flow';
    draft.direction:=p_data->>'direction';
    draft.payment_channel:=p_data->>'channel';
    draft.amount_minor:=p_data->>'amount';
    draft.currency_code:=p_data->>'currency';
    draft.priority:=(p_data->>'priority')::int;
    draft.is_active:=(p_data->>'active')::boolean;
    draft.applies_from:=case when history then null when p_id is null then clock_timestamp() else previous.applies_from end;
    if jsonb_typeof(p_data->'active') is distinct from 'boolean' or jsonb_typeof(p_data->'history') is distinct from 'boolean'
      or jsonb_typeof(p_data->'priority') is distinct from 'number'
      or (draft.amount_minor is not null and jsonb_typeof(p_data->'amount') is distinct from 'string')
      or (draft.rule_type<>'account' and not private.specific_rule_term(draft.match_value))
      or (draft.category_id is not null and not exists(select from public.categories where id=draft.category_id and user_id=p_user
        and (archived_at is null or (not draft.is_active and previous.category_id=draft.category_id))))
      or (draft.account_id is not null and not exists(select from public.accounts where id=draft.account_id
        and user_id=p_user and provider=p_provider and is_active and not is_hidden and type<>'investment'))
      then return null; end if;
  end if;

  begin
    if removing then
      -- Keeping the key until after the comparison avoids FK side effects.
      update public.category_rules set is_active=false where id=p_id returning * into draft;
    elsif p_id is not null then
      update public.category_rules set rule_type=draft.rule_type,match_value=draft.match_value,
        account_id=draft.account_id,category_id=draft.category_id,priority=draft.priority,is_active=draft.is_active,
        payment_rule=true,payment_channel=draft.payment_channel,direction=draft.direction,amount_minor=draft.amount_minor,
        currency_code=draft.currency_code,assign_flow=draft.assign_flow,applies_from=draft.applies_from
      where id=p_id returning * into draft;
    else
      insert into public.category_rules(user_id,provider,rule_type,match_value,account_id,category_id,priority,is_active,
        payment_rule,payment_channel,direction,amount_minor,currency_code,assign_flow,applies_from,created_at,updated_at)
      values(p_user,p_provider,draft.rule_type,draft.match_value,draft.account_id,draft.category_id,draft.priority,draft.is_active,
        true,draft.payment_channel,draft.direction,draft.amount_minor,draft.currency_code,draft.assign_flow,draft.applies_from,clock_timestamp(),clock_timestamp())
      returning * into draft;
    end if;

    if p_id is null and not history and not preview then return jsonb_build_object('saved',true); end if;
    select array_agg(t.id) into scope_ids from public.transactions t
      join public.accounts a on a.id=t.account_id and a.user_id=t.user_id and a.provider=t.provider
      where t.user_id=p_user and t.provider=p_provider and t.removed_at is null and t.superseded_by is null
        and a.is_active and not a.is_hidden and a.type<>'investment'
        and ((previous.is_active and private.matches_rule(previous,t,t.payment_channel))
          or (draft.is_active and private.matches_rule(draft,t,t.payment_channel)));
    with changes as materialized (
      select c.*,o.name before_category,n.name after_category from private.payment_rule_changes(p_user,p_provider,scope_ids) c
      left join public.categories o on o.id=c.old_category left join public.categories n on n.id=c.new_category
    ), totals as (
      select currency, count(*) as entries,
        sum(case when old_flow='expense' then -amount::numeric else 0 end)::text as "beforeSpending",
        sum(case when new_flow='expense' then -amount::numeric else 0 end)::text as "afterSpending",
        sum(case when old_flow='income' then amount::numeric else 0 end)::text as "beforeIncome",
        sum(case when new_flow='income' then amount::numeric else 0 end)::text as "afterIncome"
      from changes group by currency
    ), digest_input as (
      select coalesce(jsonb_agg(to_jsonb(c)-'new_rule'-'new_flow_rule' order by c.id),'[]'::jsonb) as rows from changes c
    )
    select encode(sha256(convert_to(jsonb_build_array(p_user,p_provider,p_id,p_version,
        p_data-'stamp'-'remove',removing,d.rows)::text,'UTF8')),'hex'),
      jsonb_build_object('count',jsonb_array_length(d.rows),
        'unchanged',coalesce(cardinality(scope_ids),0)-jsonb_array_length(d.rows),
        'totals',coalesce((select jsonb_agg(to_jsonb(t) order by currency) from totals t),'[]'::jsonb),
        'examples',coalesce((select jsonb_agg(jsonb_build_object('date',x.day,'label',x.label,'amount',x.amount,
          'currency',x.currency,'beforeCategory',x.before_category,'afterCategory',x.after_category,
          'beforeFlow',x.old_flow,'afterFlow',x.new_flow) order by x.day desc,x.id)
          from (select * from changes order by day desc,id limit 10) x),'[]'::jsonb))
    into stamp,report from digest_input d;
    if preview then raise exception using errcode='P1407'; end if;
    if p_data->>'stamp' is distinct from stamp then raise exception using errcode='P1408'; end if;
    changed_accounts:=private.apply_payment_rules(p_user,p_provider,scope_ids);
    if removing then delete from public.category_rules where id=p_id; end if;
    if changed_accounts is not null then
      foreach acct in array changed_accounts loop perform private.refresh_recurring_account(acct); end loop;
    end if;
    return jsonb_build_object('saved',true);
  exception when sqlstate 'P1407' then return report||jsonb_build_object('stamp',stamp);
    when sqlstate 'P1408' then return null;
  end;
exception when data_exception or integrity_constraint_violation then return null;
end;
$$;

-- Keep archived IDs readable in reports, filters and plans. Existing manual
-- assignments can survive a note edit, but stale clients cannot add new ones.
create or replace function public.edit_connected_transaction(p_user uuid,p_provider text,
  p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  if p_action='edit' and exists(select from public.categories c where c.id=(p_data->>'category')::uuid
    and c.user_id=p_user and c.archived_at is not null and not exists(
      select from public.transactions t where t.id=p_id and t.user_id=p_user and t.provider=p_provider
        and t.category_source='manual' and t.category_id=c.id)) then return false; end if;
  return private.before_delete_edit_connected_transaction($1,$2,$3,$4,$5,$6);
end;
$$;

create or replace function public.edit_reimbursements(p_user uuid,p_provider text,p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  receipt public.transactions%rowtype;
  charge public.reimbursable_expenses%rowtype;
  part jsonb;
  lines jsonb:=p_data->'lines';
  used numeric:=0;
  requested numeric;
  spent numeric;
  targets uuid[]:='{}'::uuid[];
  previous uuid[];
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  select * into receipt from public.transactions where user_id=p_user and provider=p_provider and id=p_id
    and updated_at=p_version and removed_at is null and superseded_by is null;
  if not found then return false; end if;
  if p_action='reject_reimbursement' then
    if not exists(select from public.reimbursable_receipts where id=p_id)
      or not exists(select from public.reimbursable_expenses where user_id=p_user and provider=p_provider
        and currency_code=receipt.currency_code and id=(p_data->>'expense')::uuid
        and updated_at=(p_data->>'version')::timestamptz) then return false; end if;
    insert into public.reimbursement_rejections(user_id,provider,receipt_id,expense_id)
      values(p_user,p_provider,p_id,(p_data->>'expense')::uuid) on conflict do nothing;
    update public.transactions set updated_at=clock_timestamp() where id=p_id;
    return true;
  end if;
  if p_action is distinct from 'allocate' or jsonb_typeof(lines) is distinct from 'array'
    or jsonb_array_length(lines)>50 then return false; end if;
  select array_agg(expense_id) into previous from public.reimbursement_allocations
    where receipt_id=p_id and status<>'revoked';
  if jsonb_array_length(lines)=0 then
    if previous is null then return false; end if;
  elsif not exists(select from public.reimbursable_receipts where id=p_id)
    or p_data->>'currency' is distinct from receipt.currency_code then return false; end if;

  -- An archived offset can be retained while editing other portions.
  if exists(
    select c.id,x->>'amount' from jsonb_array_elements(lines) x
    join public.categories c on c.id::text=x->>'category' and c.user_id=p_user
    where c.archived_at is not null and x->>'kind'='category_only'
    except all
    select a.category_id,a.amount_minor::text from public.reimbursement_allocations a
      where a.receipt_id=p_id and a.status='confirmed'
  ) then return false; end if;
  for part in select * from jsonb_array_elements(lines) loop
    if jsonb_typeof(part->'amount') is distinct from 'string'
       or part->>'amount' !~ '^[1-9][0-9]{0,18}$' then return false; end if;
    requested:=(part->>'amount')::numeric;
    used:=used+requested;
    if used>receipt.amount_minor then return false; end if;
    if part->>'kind'='linked_expense' then
      select * into charge from public.reimbursable_expenses where user_id=p_user and provider=p_provider
        and id=(part->>'expense')::uuid and updated_at=(part->>'version')::timestamptz
        and currency_code=receipt.currency_code;
      if not found or charge.id=any(targets) or part->>'category' is not null then return false; end if;
      select coalesce(sum(amount_minor),0) into spent from public.reimbursement_allocations
        where expense_id=charge.id and receipt_id<>p_id and status='confirmed';
      if requested+spent>charge.cost then return false; end if;
      targets:=array_append(targets,charge.id);
    elsif part->>'kind'='category_only' then
      if part->>'expense' is not null or not exists(select from public.categories
        where user_id=p_user and id=(part->>'category')::uuid) then return false; end if;
    elsif part->>'kind' in ('income','adjustment') then
      if part->>'expense' is not null or part->>'category' is not null then return false; end if;
    else return false; end if;
  end loop;

  update public.reimbursement_allocations set status='revoked',updated_at=clock_timestamp()
    where receipt_id=p_id and status<>'revoked';
  insert into public.reimbursement_allocations(user_id,provider,receipt_id,expense_id,category_id,kind,amount_minor,currency_code)
    select p_user,p_provider,p_id,(x->>'expense')::uuid,(x->>'category')::uuid,x->>'kind',
      (x->>'amount')::bigint,receipt.currency_code from jsonb_array_elements(lines) x;
  update public.transactions set updated_at=clock_timestamp()
    where id=p_id or id=any(targets) or id=any(previous);
  perform private.refresh_budget_month(p_user,p_provider,date_trunc('month',receipt.transaction_date)::date);
  return true;
end;
$$;

create or replace function public.get_budget_month(p_provider text,p_month date default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with scope as (
    select user_id,currency_code,p_provider as provider,
      coalesce(p_month,date_trunc('month',now() at time zone timezone)::date) as month
    from public.profiles where user_id=(select auth.uid()) and p_provider in ('plaid','plaid_sandbox')
      and (p_month is null or extract(day from p_month)=1)
  ), plan as (
    select s.*,b.id,b.updated_at,
      coalesce(m.income_minor,0) as income,coalesce(m.expense_minor,0) as posted,
      coalesce(m.pending_expense_minor,0) as pending,coalesce(m.saved_minor,0) as saved,m.savings_rate_bps
    from scope s left join public.budgets b using(user_id,provider,month,currency_code)
      left join public.monthly_summaries m using(user_id,provider,month,currency_code)
  ), breakdown as (
    select b.budget_category_id,
      coalesce(sum(-b.amount::numeric) filter(where b.amount::numeric<0),0) gross,
      coalesce(sum(b.amount::numeric) filter(where b.amount::numeric>0 and b.portion_id is null),0) refunds,
      coalesce(sum(b.amount::numeric) filter(where b.portion_id is not null),0) offsets
    from plan p join public.budget_entries b using(user_id,provider)
    where b.currency=p.currency_code and b.date>=p.month and b.date<p.month+interval '1 month'
      and b.flow='expense' and not b.pending group by b.budget_category_id
  ), unresolved as (
    select count(*) as n,coalesce(sum(b.unresolved_minor::numeric),0) as amount
    from plan p join public.connected_ledger b using(user_id,provider)
    where b.currency=p.currency_code and b.date>=p.month and b.date<p.month+interval '1 month'
      and not b.pending and not b.excluded_from_budget and b.unresolved_minor::numeric>0
  ), lines as (
    select c.id,c.name,c.category_key,c.archived_at is not null as archived,l.section,l.sort_order,l.target_minor as target,
      coalesce(a.posted_spend_minor,0) as posted,coalesce(a.pending_spend_minor,0) as pending,
      coalesce(a.transaction_count,0) as entries,
      coalesce(d.gross,0) gross,coalesce(d.refunds,0) refunds,coalesce(d.offsets,0) offsets
    from plan p join public.categories c on c.user_id=p.user_id
      left join breakdown d on d.budget_category_id=c.id
      left join public.budget_lines l on l.budget_id=p.id and l.category_id=c.id
      left join public.monthly_category_summaries a on a.user_id=p.user_id and a.provider=p.provider
        and a.month=p.month and a.currency_code=p.currency_code and a.category_id=c.id
  ), allocation as (select coalesce(sum(target),0) as target from lines)
  select jsonb_build_object(
    'unresolvedCount',u.n,'unresolved',u.amount::text,
    'offsets',(select coalesce(sum(offsets),0)::text from lines),
    'refunds',(select coalesce(sum(refunds),0)::text from lines),
    'gross',(select coalesce(sum(gross),0)::text from lines),
    'month',p.month,'currency',p.currency_code,'version',p.updated_at,
    'canCopy',p.id is null and exists(select 1 from public.budgets b where b.user_id=p.user_id
      and b.provider=p.provider and b.currency_code=p.currency_code and b.month=p.month-interval '1 month'
      and exists(select from public.budget_lines l join public.categories c on c.id=l.category_id
        where l.budget_id=b.id and c.archived_at is null)),
    'income',p.income::text,'posted',p.posted::text,'pending',p.pending::text,
    'saved',p.saved::text,'rate',p.savings_rate_bps::text,
    'target',a.target::text,'unallocated',(p.income-a.target)::text,
    'committed',(p.posted+p.pending)::text,
    'progress',case when a.target>0 then round((p.posted+p.pending)*10000/a.target)::text end,
    'categories',(select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'key',category_key,'archived',archived,'section',section,'target',target::text,
      'posted',posted::text,'pending',pending::text,'entries',entries,
      'gross',gross::text,'refunds',refunds::text,'offsets',offsets::text,
      'remaining',(target-posted-pending)::text,
      'progress',case when target>0 then round((posted+pending)*10000/target)::text end
    ) order by sort_order,name,id) from lines)
  ) from plan p cross join allocation a cross join unresolved u
$$;

create or replace function private.before_delete_edit_budget(p_user uuid,p_provider text,p_month date,p_currency text,
  p_version timestamptz,p_action text,p_lines jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  current_plan public.budgets%rowtype;
  source_id uuid;
  plan_id uuid;
begin
  perform 1 from public.profiles where user_id=p_user and currency_code=p_currency for update;
  if not found or p_provider not in ('plaid','plaid_sandbox') or p_month is null
    or extract(day from p_month)<>1 then return false; end if;
  select * into current_plan from public.budgets where user_id=p_user and provider=p_provider
    and month=p_month and currency_code=p_currency;
  if current_plan.updated_at is distinct from p_version then return false; end if;
  if p_action='delete_budget' then
    delete from public.budgets where id=current_plan.id;
    return found;
  elsif p_action='copy_previous_month' then
    if current_plan.id is not null then return false; end if;
    select id into source_id from public.budgets where user_id=p_user and provider=p_provider
      and currency_code=p_currency and month=p_month-interval '1 month';
    if not found or not exists(select from public.budget_lines l join public.categories c on c.id=l.category_id
      where l.budget_id=source_id and c.archived_at is null) then return false; end if;
  elsif p_action='save_budget' then
    if jsonb_typeof(p_lines) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_lines)=0 or
      (select count(distinct c.id) from jsonb_array_elements(p_lines) x
       join public.categories c on c.user_id=p_user and c.id::text=x->>'category'
       where (c.archived_at is null or exists(select from public.budget_lines l
         where l.budget_id=current_plan.id and l.category_id=c.id)) and x->>'section' in ('Fixed','Flexible','Goals') and jsonb_typeof(x->'target')='string'
         and x->>'target' ~ '^(0|[1-9][0-9]{0,18})$'
         and (x->>'target')::numeric<=9223372036854775807)<>jsonb_array_length(p_lines)
    then return false; end if;
  else
    return false;
  end if;
  if current_plan.id is null then
    insert into public.budgets(user_id,provider,month,currency_code) values(p_user,p_provider,p_month,p_currency)
      returning id into plan_id;
  else
    plan_id := current_plan.id;
    update public.budgets set updated_at=clock_timestamp() where id=plan_id;
    delete from public.budget_lines where budget_id=plan_id;
  end if;
  if source_id is not null then
    insert into public.budget_lines(user_id,budget_id,category_id,section,target_minor,sort_order)
      select p_user,plan_id,category_id,section,target_minor,sort_order
        from public.budget_lines l where budget_id=source_id and exists(
          select from public.categories c where c.id=l.category_id and c.archived_at is null);
  else
    insert into public.budget_lines(user_id,budget_id,category_id,section,target_minor,sort_order)
      select p_user,plan_id,(line->>'category')::uuid,line->>'section',(line->>'target')::bigint,position
        from jsonb_array_elements(p_lines) with ordinality as lines(line,position);
  end if;
  return true;
end;
$$;

-- Include category lifecycle metadata in the existing owner export.
create or replace function public.finance_export(p_user uuid,p_environment text,p_action text,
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
        select id,date,account,merchant,amount,currency,category,flow,pending,excluded_from_budget,payment_channel,offset_minor,recovered_minor,unresolved_minor,note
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
      select id,category_key,name,archived_at,paused_imports,updated_at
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
        payment_rule,payment_channel,direction,amount_minor,currency_code,assign_flow,applies_from,
        created_at,updated_at
      from public.category_rules where user_id=p_user and provider=src
    ) r
    union all
    select 'transactions',to_jsonb(r) from (
      select id,account_id,transaction_date,authorized_at,posted_at,merchant_name_raw,
        merchant_name_clean,merchant_name_override,description_raw,amount_minor::text,
        currency_code,pending,category_id,category_source,category_rule_id,
        cashflow_type,cashflow_source,cashflow_rule_id,payment_channel,is_transfer,transfer_group_id,transfer_conflict,
        superseded_by,note,excluded_from_budget,removed_at,created_at,updated_at
      from public.transactions where user_id=p_user and provider=src
    ) r
    union all
    select 'reimbursement_allocations',to_jsonb(r) from (
      select id,receipt_id,expense_id,category_id,kind,amount_minor::text,currency_code,status,reason,created_at,updated_at
      from public.reimbursement_allocations where user_id=p_user and provider=src
    ) r
    union all
    select 'reimbursement_rejections',to_jsonb(r) from (
      select receipt_id,expense_id,rejected_at from public.reimbursement_rejections where user_id=p_user and provider=src
    ) r
    union all
    select 'payment_review',to_jsonb(r) from (
      select id,review,unresolved_minor,offset_minor,recovered_minor from public.connected_ledger
      where user_id=p_user and provider=src and (payment_channel is not null or recovered_minor<>'0')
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
