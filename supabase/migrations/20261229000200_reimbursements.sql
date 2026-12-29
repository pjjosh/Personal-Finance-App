-- Owners replace one receipt's split atomically. Old decisions are retained.
create table public.reimbursement_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  provider text not null check(provider in ('plaid','plaid_sandbox')),
  receipt_id uuid not null,
  expense_id uuid,
  category_id uuid,
  kind text not null check(kind in ('linked_expense','category_only','income','adjustment')),
  amount_minor bigint not null check(amount_minor>0),
  currency_code text not null check(currency_code ~ '^[A-Z]{3}$'),
  status text not null default 'confirmed' check(status in ('confirmed','needs_review','revoked')),
  reason text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check(receipt_id<>expense_id),
  check((kind='linked_expense')=(expense_id is not null)),
  check((kind='category_only')=(category_id is not null)),
  foreign key(user_id,provider,receipt_id) references public.transactions(user_id,provider,id) on delete cascade,
  foreign key(user_id,provider,expense_id) references public.transactions(user_id,provider,id) on delete cascade,
  foreign key(user_id,category_id) references public.categories(user_id,id)
);
create index reimbursement_receipts on public.reimbursement_allocations(receipt_id,status);
create index reimbursement_charges on public.reimbursement_allocations(expense_id,status) where expense_id is not null;
create table public.reimbursement_rejections (
  user_id uuid not null references auth.users on delete cascade,
  provider text not null check(provider in ('plaid','plaid_sandbox')),
  receipt_id uuid not null,
  expense_id uuid not null,
  rejected_at timestamptz not null default clock_timestamp(),
  primary key(receipt_id,expense_id),
  check(receipt_id<>expense_id),
  foreign key(user_id,provider,receipt_id) references public.transactions(user_id,provider,id) on delete cascade,
  foreign key(user_id,provider,expense_id) references public.transactions(user_id,provider,id) on delete cascade
);
create index reimbursement_rejected_expense on public.reimbursement_rejections(expense_id);
alter table public.reimbursement_allocations enable row level security;
alter table public.reimbursement_rejections enable row level security;
revoke all on public.reimbursement_allocations,public.reimbursement_rejections from public,anon,authenticated,service_role;
grant select on public.reimbursement_allocations,public.reimbursement_rejections to authenticated;
create policy read_own_allocations on public.reimbursement_allocations for select to authenticated
  using (user_id=(select auth.uid()));
create policy read_own_rejections on public.reimbursement_rejections for select to authenticated
  using (user_id=(select auth.uid()));

-- A ledger row remains the actual bank movement. Only the budget projection splits it.
create or replace view public.connected_ledger with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.account_id,coalesce(nullif(a.nickname,''),a.name) account,
   t.transaction_date as date,t.amount_minor::text amount,t.currency_code currency,t.pending,
   coalesce(t.merchant_name_override,t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') merchant,
   coalesce(t.merchant_name_clean,t.merchant_name_raw) original_merchant,
   t.description_raw description,t.merchant_name_override as override,t.note,
   t.category_id,c.name category,t.category_source,t.cashflow_type flow,t.cashflow_source,
   t.transfer_group_id,t.transfer_conflict,t.updated_at,
   t.transfer_conflict or t.cashflow_source in ('unclassified','possible_transfer','account_candidate','wallet_bank_review','zelle_conflict','payment_reversal')
     or coalesce(parts.conflict,false) or unresolved.minor>0
     or (t.cashflow_type='expense' and c.category_key='uncategorized')
     or exists(select 1 from public.transfer_candidates r
        where not r.rejected and (r.outgoing_id=t.id or r.incoming_id=t.id)) as review,
   t.excluded_from_budget,t.payment_channel,unresolved.minor::text unresolved_minor,
   coalesce(parts.offsets,0)::text offset_minor,coalesce(parts.recovered,0)::text recovered_minor,
   coalesce(parts.lines,'[]'::jsonb) as portions
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 left join public.categories c on c.id=t.category_id
 cross join lateral (
   select bool_or(x.status='needs_review') conflict,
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
       order by x.created_at,x.id) lines
   from public.reimbursement_allocations x
   left join public.transactions e on e.id=x.expense_id
   left join public.categories k on k.id=coalesce(x.category_id,e.category_id)
   left join public.transactions o on o.id=case when x.receipt_id=t.id then x.expense_id else x.receipt_id end
   left join public.accounts oa on oa.id=o.account_id
   where (x.receipt_id=t.id or x.expense_id=t.id) and x.status<>'revoked'
     and x.user_id=t.user_id and x.provider=t.provider
 ) parts
 cross join lateral (select case when t.cashflow_source in ('wallet_review','zelle_review','zelle_conflict','payment_reversal')
    then greatest(abs(t.amount_minor::numeric)-coalesce(parts.allocated,0),0) else 0 end minor) unresolved
 where a.is_active and not a.is_hidden and t.removed_at is null and t.superseded_by is null;

-- Preserve the original budget column order and receipt ID for detail navigation.
-- Each portion carries a distinct key for pagination. Adjustments never contribute.
create or replace view public.budget_entries with (security_invoker=true) as
 select l.id,l.user_id,l.provider,l.account_id,l.account,l.date,
    coalesce(x.amount_minor::text,l.amount) amount,l.currency,l.pending,l.merchant,l.original_merchant,
    l.description,l.override,l.note,case when x.id is null then l.category_id else k.id end category_id,
    case when x.id is null then l.category else k.name end category,l.category_source,
    case when x.id is null then l.flow when x.kind='income' then 'income' else 'expense' end flow,
    l.cashflow_source,l.transfer_group_id,l.transfer_conflict,l.updated_at,l.review,l.excluded_from_budget,
    coalesce(k.id,f.id) as budget_category_id, x.id as portion_id,x.kind as portion_kind,x.expense_id,l.payment_channel
 from public.connected_ledger l
 join public.categories f on f.user_id=l.user_id and f.category_key='uncategorized'
 left join public.reimbursement_allocations x on x.receipt_id=l.id and x.status='confirmed'
 left join public.transactions e on e.id=x.expense_id
 left join public.categories k on k.id=case when x.id is null then l.category_id else coalesce(x.category_id,e.category_id) end
 where not l.excluded_from_budget and (
   (x.id is null and (l.flow='expense' or (l.flow='income' and not l.pending)))
   or (not l.pending and l.flow='adjustment' and x.kind in ('linked_expense','category_only','income'))
 );

-- Use the ledger version for optimistic concurrency on both ends. A second edit
-- in the same database transaction must also invalidate a stale client version.
create function private.ledger_version() returns trigger language plpgsql set search_path='' as $$
begin
  new.updated_at:=greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
  return new;
end;
$$;
drop trigger transactions_set_updated_at on public.transactions;
create trigger transactions_set_updated_at before update on public.transactions
  for each row execute function private.ledger_version();
revoke all on function private.ledger_version() from public,anon,authenticated,service_role;

-- Eligibility is shared by mutation and the read-only search. The receipt's own
-- current portions are replaceable. Other receipts consume the same charge cap.
create view public.reimbursable_expenses with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.transaction_date,t.currency_code,t.category_id,t.updated_at,
   coalesce(t.merchant_name_override,t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') merchant,
   -t.amount_minor::numeric cost
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 where not t.pending and t.removed_at is null and t.superseded_by is null and not t.excluded_from_budget
   and a.is_active and not a.is_hidden and a.type<>'investment' and not private.payment_reversal(t) and t.cashflow_type='expense' and t.amount_minor<0
   and t.transfer_group_id is null and not t.transfer_conflict and t.cashflow_source is distinct from 'wallet_bank_review'
   and not exists(select from public.transfer_candidates p where t.id in (p.outgoing_id,p.incoming_id) and not p.rejected);
revoke all on public.reimbursable_expenses from public,anon,authenticated,service_role;
grant select on public.reimbursable_expenses to authenticated;

create view public.reimbursable_receipts with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.transaction_date,t.currency_code,t.amount_minor,t.updated_at,
   case when t.category_source in ('rule','manual') then t.category_id end preferred_category,
   coalesce(t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'') label
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 where not t.pending and t.removed_at is null and t.superseded_by is null and not t.excluded_from_budget
   and a.is_active and not a.is_hidden and a.type<>'investment' and not private.payment_reversal(t) and t.amount_minor>0 and t.cashflow_type='adjustment'
   and t.payment_channel in ('venmo','zelle') and t.cashflow_source in ('wallet_review','zelle_review')
   and t.transfer_group_id is null and not t.transfer_conflict
   and not exists(select from public.transfer_candidates p where t.id in (p.outgoing_id,p.incoming_id) and not p.rejected);
revoke all on public.reimbursable_receipts from public,anon,authenticated,service_role;
grant select on public.reimbursable_receipts to authenticated;

create function public.edit_reimbursements(p_user uuid,p_provider text,p_id uuid,p_version timestamptz,p_action text,p_data jsonb)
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
revoke all on function public.edit_reimbursements(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_reimbursements(uuid,text,uuid,timestamptz,text,jsonb) to service_role;

-- Re-evaluate the actual receipt month even if a linked charge changes in
-- another month. Suspended decisions require a fresh explicit confirmation.
create function private.recheck_reimbursements(p_id uuid,p_reason text,p_old_date date default null)
returns void language plpgsql set search_path='' as $$
declare r record;
begin
  for r in select distinct t.user_id,t.provider,t.id,t.transaction_date
    from public.reimbursement_allocations a join public.transactions t on t.id=a.receipt_id
    where (a.receipt_id=p_id or a.expense_id=p_id) and a.status='confirmed'
  loop
    perform 1 from public.profiles where user_id=r.user_id for update;
    if p_reason is not null then
      update public.reimbursement_allocations set status='needs_review',reason=p_reason,updated_at=clock_timestamp()
        where receipt_id=r.id and (receipt_id=p_id or expense_id=p_id) and status='confirmed';
    end if;
    if r.id<>p_id or p_old_date is null then
      update public.transactions set updated_at=clock_timestamp() where id=r.id;
    end if;
    perform private.refresh_budget_month(r.user_id,r.provider,date_trunc('month',r.transaction_date)::date);
    if r.id=p_id and p_old_date is distinct from r.transaction_date and p_old_date is not null then
      perform private.refresh_budget_month(r.user_id,r.provider,date_trunc('month',p_old_date)::date);
    end if;
  end loop;
end;
$$;

create function private.reimbursement_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare reason text;
begin
  if private.payment_reversal(new) then reason:='reversal';
  elsif new.pending or new.removed_at is not null or new.superseded_by is not null or new.excluded_from_budget
    or new.transfer_group_id is not null or new.transfer_conflict then reason:='ineligible';
  elsif (new.amount_minor,new.currency_code,new.account_id,new.payment_channel)
    is distinct from (old.amount_minor,old.currency_code,old.account_id,old.payment_channel) then reason:='movement_changed';
  elsif new.cashflow_type is distinct from old.cashflow_type or
    (new.amount_minor>0 and new.cashflow_source='manual')
    or new.cashflow_source='wallet_bank_review' then reason:='classification_changed';
  end if;
  perform private.recheck_reimbursements(new.id,reason,old.transaction_date);
  return null;
end;
$$;
create trigger revalidate_reimbursements after update on public.transactions for each row
  when ((new.amount_minor,new.transaction_date,new.currency_code,new.account_id,new.payment_channel,new.category_id,
         new.cashflow_type,new.cashflow_source,new.transfer_group_id,new.transfer_conflict,new.pending,
         new.removed_at,new.superseded_by,new.excluded_from_budget,new.description_raw,new.merchant_name_raw,new.provider_category_detailed) is distinct from
        (old.amount_minor,old.transaction_date,old.currency_code,old.account_id,old.payment_channel,old.category_id,
         old.cashflow_type,old.cashflow_source,old.transfer_group_id,old.transfer_conflict,old.pending,
         old.removed_at,old.superseded_by,old.excluded_from_budget,old.description_raw,old.merchant_name_raw,old.provider_category_detailed))
  execute function private.reimbursement_change();

create function private.reimbursement_visibility() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  for target in select t.id from public.transactions t where t.account_id=new.id and exists(
    select from public.reimbursement_allocations a where t.id in (a.receipt_id,a.expense_id) and a.status='confirmed')
  loop
    perform private.recheck_reimbursements(target,'account_unavailable');
  end loop;
  return null;
end;
$$;
create trigger reimbursement_visibility after update of is_hidden,is_active on public.accounts for each row
  when ((new.is_hidden or not new.is_active) and (new.is_hidden<>old.is_hidden or new.is_active<>old.is_active))
  execute function private.reimbursement_visibility();
revoke all on function private.recheck_reimbursements(uuid,text,date),private.reimbursement_change(),
  private.reimbursement_visibility() from public,anon,authenticated,service_role;

-- A later sync can introduce a competing wallet funding leg after confirmation.
create function private.review_competing_transfer() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform private.recheck_reimbursements(new.incoming_id,'possible_transfer');
  perform private.recheck_reimbursements(new.outgoing_id,'possible_transfer');
  return null;
end;
$$;
create trigger reimbursement_transfer after insert on public.transfer_candidates
  for each row when (not new.rejected) execute function private.review_competing_transfer();
revoke all on function private.review_competing_transfer() from public,anon,authenticated,service_role;
