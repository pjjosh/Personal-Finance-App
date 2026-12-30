-- Merchant credits already reduce spending. A link moves that contribution
-- to the purchase category in the credit month. It never adds a second one.
alter table public.reimbursement_allocations
  drop constraint reimbursement_allocations_kind_check,
  drop constraint reimbursement_allocations_check1,
  add check (kind in ('linked_expense','merchant_refund','category_only','income','adjustment')),
  add check ((kind in ('linked_expense','merchant_refund'))=(expense_id is not null)),
  add column undo_available boolean not null default false;

create or replace view public.reimbursable_receipts with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.transaction_date,t.currency_code,t.amount_minor,t.updated_at,
   case when t.category_source in ('rule','manual') then t.category_id end preferred_category,
   coalesce(t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'') label, t.cashflow_type='expense' as is_refund
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 where not t.pending and t.removed_at is null and t.superseded_by is null and not t.excluded_from_budget
   and a.is_active and not a.is_hidden and a.type<>'investment' and not private.payment_reversal(t) and t.amount_minor>0
   and ((t.cashflow_type='adjustment' and t.payment_channel in ('venmo','zelle')
       and t.cashflow_source in ('wallet_review','zelle_review'))
     or (t.cashflow_type='expense' and t.payment_channel is null and t.cashflow_source in ('refund','manual')))
   and t.transfer_group_id is null and not t.transfer_conflict
   and not exists(select from public.transfer_candidates p where t.id in (p.outgoing_id,p.incoming_id) and not p.rejected);

create or replace view public.connected_ledger with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.account_id,coalesce(nullif(a.nickname,''),a.name) account,
   t.transaction_date as date,t.amount_minor::text amount,t.currency_code currency,t.pending,
   coalesce(t.merchant_name_override,t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') merchant,
   coalesce(t.merchant_name_clean,t.merchant_name_raw) original_merchant,
   t.description_raw description,t.merchant_name_override as override,t.note,
   t.category_id,c.name category,t.category_source,t.cashflow_type flow,t.cashflow_source,
   t.transfer_group_id,t.transfer_conflict,t.updated_at,
   cardinality(reasons.codes)>0 as review,
   t.excluded_from_budget,t.payment_channel,unresolved.minor::text unresolved_minor,
   coalesce(parts.offsets,0)::text offset_minor,coalesce(parts.recovered,0)::text recovered_minor,
   coalesce(parts.lines,'[]'::jsonb) as portions,
   reasons.codes review_reasons,
   coalesce(parts.undo,'[]'::jsonb) undo_refunds,
   coalesce(parts.refunded,0)::text refunded_minor,
   coalesce(parts.linked_refund,0)::text linked_refund_minor,
   coalesce(t.amount_minor>0 and t.cashflow_type='expense' and t.payment_channel is null
     and t.cashflow_source in ('refund','manual') and not private.payment_reversal(t),false) is_refund
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 left join public.categories c on c.id=t.category_id
 cross join lateral (
   select sum(x.amount_minor) filter(where x.status='confirmed' and x.kind='merchant_refund' and x.expense_id=t.id) refunded,
     sum(x.amount_minor) filter(where x.status='confirmed' and x.kind='merchant_refund' and x.receipt_id=t.id) linked_refund,
     jsonb_agg(jsonb_build_object('expense',e.id,'amount',x.amount_minor::text,'version',e.updated_at,
       'label',coalesce(e.merchant_name_override,e.merchant_name_clean,e.merchant_name_raw,e.description_raw,'Transaction'),
       'category',k.name) order by x.id)
       filter(where x.undo_available and x.receipt_id=t.id and x.status='revoked'
         and e.removed_at is null and oa.is_active and not oa.is_hidden) undo,
     bool_or(x.status='needs_review') conflict,
     sum(x.amount_minor) filter(where x.status='confirmed' and x.receipt_id=t.id) allocated,
     sum(x.amount_minor) filter(where x.status='confirmed' and x.receipt_id=t.id
       and x.kind in ('linked_expense','category_only')) offsets,
     sum(x.amount_minor) filter(where x.status='confirmed' and x.expense_id=t.id) recovered,
     jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'status',x.status,'reason',x.reason,
       'amount',x.amount_minor::text,'currency',x.currency_code,'receipt',x.receipt_id,'expense',x.expense_id,
       'category',coalesce(x.category_id,e.category_id),'categoryName',k.name,
       'otherVersion',o.updated_at,'otherDate',o.transaction_date,
       'otherLabel',case when o.removed_at is null and oa.is_active and not oa.is_hidden
          then coalesce(o.merchant_name_override,o.merchant_name_clean,o.merchant_name_raw,o.description_raw,'Transaction') end)
       order by x.created_at,x.id) filter(where x.status<>'revoked') lines
   from public.reimbursement_allocations x
   left join public.transactions e on e.id=x.expense_id
   left join public.categories k on k.id=coalesce(x.category_id,e.category_id)
   left join public.transactions o on o.id=case when x.receipt_id=t.id then x.expense_id else x.receipt_id end
   left join public.accounts oa on oa.id=o.account_id
   where (x.receipt_id=t.id or x.expense_id=t.id) and (x.status<>'revoked' or (x.undo_available and x.receipt_id=t.id))
     and x.user_id=t.user_id and x.provider=t.provider
 ) parts
 cross join lateral (select case when t.cashflow_source in ('wallet_review','zelle_review','zelle_conflict','payment_reversal')
    then greatest(abs(t.amount_minor::numeric)-coalesce(parts.allocated,0),0) else 0 end minor) unresolved
 cross join lateral (select array_remove(array[
   case when t.transfer_conflict then 'transfer_changed' end,
   case when exists(select from public.transfer_candidates r where not r.rejected
     and t.id in (r.outgoing_id,r.incoming_id)) then 'check_transfer' end,
   case when parts.conflict then 'check_links' end,
   case when t.cashflow_source in ('possible_transfer','account_candidate') then 'possible_transfer'
     when t.cashflow_source='wallet_bank_review' then 'funding'
     when t.cashflow_source in ('zelle_conflict','payment_reversal') then t.cashflow_source
     when t.cashflow_source='unclassified' then 'purpose'
     when unresolved.minor>0 then case when t.amount_minor<0 then 'sent'
       when parts.allocated>0 then 'remainder' else 'received' end end,
   case when t.cashflow_type='expense' and coalesce(c.category_key,'uncategorized')='uncategorized'
      and (t.amount_minor<0 or coalesce(parts.linked_refund,0)<t.amount_minor) then 'category' end
 ],null) codes) reasons
 where a.is_active and not a.is_hidden and t.removed_at is null and t.superseded_by is null;

create or replace view public.budget_entries with (security_invoker=true) as
 select l.id,l.user_id,l.provider,l.account_id,l.account,l.date,
    case when x.id is not null then x.amount_minor::text
      when l.is_refund then (l.amount::numeric-l.linked_refund_minor::numeric)::text else l.amount end amount,l.currency,l.pending,l.merchant,l.original_merchant,
    l.description,l.override,l.note,case when x.id is null then l.category_id else k.id end category_id,
    case when x.id is null then l.category else k.name end category,l.category_source,
    case when x.id is null then l.flow when x.kind='income' then 'income' else 'expense' end flow,
    l.cashflow_source,l.transfer_group_id,l.transfer_conflict,l.updated_at,l.review,l.excluded_from_budget,
    coalesce(k.id,f.id) as budget_category_id, x.id as portion_id,x.kind as portion_kind,x.expense_id,l.payment_channel
 from public.connected_ledger l
 join public.categories f on f.user_id=l.user_id and f.category_key='uncategorized'
 -- Exactly one standalone row for an unlinked credit or its remaining balance.
 cross join lateral (
   select a.id,a.kind,a.amount_minor,a.category_id,a.expense_id
   from public.reimbursement_allocations a where a.receipt_id=l.id and a.status='confirmed'
   union all
   select null::uuid,null::text,null::bigint,null::uuid,null::uuid
   where (l.flow='expense' or (l.flow='income' and not l.pending))
     and (not l.is_refund or l.linked_refund_minor::numeric<l.amount::numeric)
 ) x
 left join public.transactions e on e.id=x.expense_id
 left join public.categories k on k.id=case when x.id is null then l.category_id else coalesce(x.category_id,e.category_id) end
 where not l.excluded_from_budget and (
   (x.id is null and (l.flow='expense' or (l.flow='income' and not l.pending)))
   or (l.is_refund and not l.pending and x.kind='merchant_refund')
   or (not l.pending and l.flow='adjustment' and x.kind in ('linked_expense','category_only','income'))
 );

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
      coalesce(sum(b.amount::numeric) filter(where b.amount::numeric>0 and (b.portion_id is null or b.portion_kind='merchant_refund')),0) refunds,
      coalesce(sum(b.amount::numeric) filter(where b.portion_kind in ('category_only','linked_expense')),0) offsets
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

-- A credit is a partial or full merchant refund only when its own flow
-- already reduces spending. Peer receipts cannot submit merchant lines.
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
    if part->>'kind' is null or (part->>'kind'='merchant_refund')<>(receipt.cashflow_type='expense')
      then return false; end if;
    if part->>'kind' in ('linked_expense','merchant_refund') then
      select * into charge from public.reimbursable_expenses where user_id=p_user and provider=p_provider
        and id=(part->>'expense')::uuid and updated_at=(part->>'version')::timestamptz
        and currency_code=receipt.currency_code;
      if not found or (receipt.cashflow_type='expense' and charge.transaction_date>receipt.transaction_date)
        or charge.id=any(targets) or part->>'category' is not null then return false; end if;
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

  -- One undo level. Restoring stages a new explicit, version-checked allocation.
  update public.reimbursement_allocations set undo_available=false where receipt_id=p_id and undo_available;
  update public.reimbursement_allocations set status='revoked',updated_at=clock_timestamp(),
    undo_available=(kind='merchant_refund' and status='confirmed')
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

create or replace function private.reimbursement_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare reason text;
begin
  if private.payment_reversal(new) then reason:='reversal';
  elsif new.pending or new.removed_at is not null or new.superseded_by is not null or new.excluded_from_budget
    or new.transfer_group_id is not null or new.transfer_conflict then reason:='ineligible';
  elsif (new.amount_minor,new.currency_code,new.account_id,new.payment_channel)
    is distinct from (old.amount_minor,old.currency_code,old.account_id,old.payment_channel) then reason:='movement_changed';
  elsif new.cashflow_type is distinct from old.cashflow_type or
    (new.amount_minor>0 and new.cashflow_source='manual' and old.cashflow_source is distinct from 'manual')
    or (new.amount_minor>0 and new.cashflow_type='expense' and new.cashflow_source not in ('refund','manual'))
    or new.cashflow_source='wallet_bank_review' then reason:='classification_changed';
  elsif new.transaction_date<>old.transaction_date and exists(
    select from public.reimbursement_allocations x
      join public.transactions e on e.id=x.expense_id join public.transactions r on r.id=x.receipt_id
      where new.id in (x.expense_id,x.receipt_id) and x.kind='merchant_refund'
        and x.status='confirmed' and e.transaction_date>r.transaction_date) then reason:='date_changed';
  end if;
  perform private.recheck_reimbursements(new.id,reason,old.transaction_date);
  return null;
end;
$$;

create or replace function public.get_reimbursement_options(p_provider text,p_receipt uuid,p_search text default null,
  p_page integer default 0,p_days integer default 30)
returns jsonb language sql stable security invoker set search_path='' as $$
  with receipt as materialized (
    select r.*,r.amount_minor-coalesce((select sum(amount_minor) from public.reimbursement_allocations
      where receipt_id=r.id and status='confirmed'),0) remaining
    from public.reimbursable_receipts r
    where r.user_id=(select auth.uid()) and r.provider=p_provider and r.id=p_receipt
      and p_days between 1 and 90 and p_page>=0 and coalesce(length(p_search),0)<=160
  ), eligible as (
    select e.*,r.is_refund,r.remaining,r.transaction_date-e.transaction_date age,r.label,c.name category,
      e.category_id=r.preferred_category and c.category_key<>'uncategorized' as same_category,
      e.cost-coalesce((select sum(x.amount_minor) from public.reimbursement_allocations x
        where x.expense_id=e.id and x.receipt_id<>r.id and x.status='confirmed'),0) capacity
    from receipt r join public.reimbursable_expenses e
      using(user_id,provider,currency_code)
    left join public.categories c on c.id=e.category_id
    where (not r.is_refund or e.transaction_date<=r.transaction_date)
      and case when p_search is not null then strpos(lower(e.merchant),lower(trim(p_search)))>0
      else r.remaining>0 and e.transaction_date between r.transaction_date-p_days and r.transaction_date
        and not exists(select from public.reimbursement_rejections j where j.expense_id=e.id and j.receipt_id=r.id)
        and not exists(select from public.reimbursement_allocations a where a.expense_id=e.id
          and a.receipt_id=r.id and a.status<>'revoked') end
  ), windowed as materialized (
    select * from eligible where capacity>0 or is_refund
    order by transaction_date desc,id desc
    limit case when p_search is null then 250 else 26 end
    offset case when p_search is null then 0 else greatest(0,p_page::bigint)*25 end
  ), evidence as (
    select w.*,
      case when remaining=capacity then 50 when cost in (remaining*2,remaining*3,remaining*4)
        and remaining<=capacity then 20 else 10 end amount_points,
      case when p_search is null then exists(
        select from regexp_split_to_table(lower(left(label,256)),'[^[:alnum:]]+') word
        where length(word)>=4 and word ~ '[[:alpha:]]'
          and word not in ('zelle','venmo','payment','payments','from','transfer','transaction','debit','credit','purchase','online','refund','return','returned','merchant','card')
          and word=any(regexp_split_to_array(lower(left(merchant,256)),'[^[:alnum:]]+'))
      ) else false end common_word
    from windowed w
  ), ranked as (
    select e.*,case when p_search is null then (case when is_refund and capacity=0 then 0 else amount_points end)+greatest(0,30-age)+
      case when common_word then 15 else 0 end + case when same_category then 5 else 0 end else 0 end score
    from evidence e
  ), candidates as (
    select *,count(*) over(partition by score)>1 as tied
    from ranked where p_search is not null or (is_refund and common_word) or (not is_refund and score>=30)
    order by score desc,transaction_date desc,id desc limit case when p_search is null then 5 else 26 end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'version',updated_at,'date',transaction_date,'merchant',merchant,'category',category,
    'amount',cost::text,'capacity',capacity::text,'score',score,'scoringVersion',1,
    'ambiguous',p_search is null and tied,
    'reasons',case when p_search is null then array_remove(array[
      case when capacity=0 then 'Already recovered'
        when amount_points=50 then 'Exact remaining amount'
        when amount_points=20 and not is_refund then 'Possible equal share' else 'Partial amount' end,
      case when age=0 then 'Same day' when age=1 then '1 day earlier' else age||' days earlier' end,
      case when common_word then 'Similar wording' end,case when same_category then 'Same category' end],null) else '{}'::text[] end)
    order by score desc,transaction_date desc,id desc),'[]') from candidates
$$;

-- Guided review requires a deliberate purchase choice and a real expense
-- category. Keep notes, merchant and the provider's original movement intact.
create or replace function public.edit_connected_transaction(p_user uuid,p_provider text,
  p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_edit_finance(p_user,p_provider) then return false; end if;
  if p_action='purchase' then
    select jsonb_build_object('flow','expense','category',c.id,'note',t.note,'merchant',t.merchant_name_override)
      into p_data from public.transactions t
      join public.categories c on c.id=(p_data->>'category')::uuid and c.user_id=t.user_id
      join public.accounts a on a.id=t.account_id and a.user_id=t.user_id and a.provider=t.provider
      where t.id=p_id and t.user_id=p_user and t.provider=p_provider and t.updated_at=p_version
        and c.archived_at is null and c.category_key not in ('uncategorized','income')
        and t.amount_minor<0 and not t.pending and not t.excluded_from_budget
        and t.cashflow_source in ('wallet_review','zelle_review','unclassified','provider','rule','manual')
        and (t.cashflow_type='expense' or t.cashflow_source in ('wallet_review','zelle_review','unclassified'))
        and not private.payment_reversal(t) and not t.transfer_conflict and t.transfer_group_id is null
        and a.is_active and not a.is_hidden and a.type<>'investment';
    if not found then return false; end if;
    p_action:='edit';
  end if;
  if p_action='edit' and p_data->>'flow'<>'auto' and exists(
    select from public.transfer_candidates where user_id=p_user and provider=p_provider and not rejected
      and p_id in (outgoing_id,incoming_id)) then return false; end if;
  if p_action='edit' and exists(select from public.categories c where c.id=(p_data->>'category')::uuid
    and c.user_id=p_user and c.archived_at is not null and not exists(
      select from public.transactions t where t.id=p_id and t.user_id=p_user and t.provider=p_provider
        and t.category_source='manual' and t.category_id=c.id)) then return false; end if;
  return private.before_delete_edit_connected_transaction($1,$2,$3,$4,$5,$6);
end;
$$;

-- Show protected and already classified matches alongside the proposed changes.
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
        'unchangedExamples',coalesce((select jsonb_agg(to_jsonb(u)) from (
          select t.transaction_date as date,coalesce(case when t.payment_channel is not null then t.description_raw end,
            t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') label,
            t.amount_minor::text amount,t.currency_code currency
          from public.transactions t where t.id=any(scope_ids) and t.user_id=p_user and t.provider=p_provider
            and not exists(select from changes c where c.id=t.id)
          order by t.transaction_date desc,t.id limit 10) u),'[]'::jsonb),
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
