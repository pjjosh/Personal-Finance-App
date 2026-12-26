-- Monthly plans are independent of actual activity. Deleting a plan leaves history intact.
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('plaid','plaid_sandbox')),
  month date not null check (extract(day from month)=1),
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp(),
  unique(user_id,id),
  unique(user_id,provider,month,currency_code)
);
create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  budget_id uuid not null,
  category_id uuid not null,
  section text not null check (section in ('Fixed','Flexible','Goals')),
  target_minor bigint not null check (target_minor>=0),
  sort_order integer not null check (sort_order>=0),
  unique(budget_id,category_id),
  foreign key(user_id,budget_id) references public.budgets(user_id,id) on delete cascade,
  foreign key(user_id,category_id) references public.categories(user_id,id)
);

-- Sums can exceed a single transaction's bigint range.
create table public.monthly_summaries (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('plaid','plaid_sandbox')),
  month date not null check (extract(day from month)=1),
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  income_minor numeric not null,
  expense_minor numeric not null,
  pending_expense_minor numeric not null,
  saved_minor numeric generated always as (income_minor-expense_minor) stored,
  savings_rate_bps numeric generated always as (
    case when income_minor>0 then round((income_minor-expense_minor)*10000/income_minor) end
  ) stored,
  updated_at timestamptz not null default now(),
  primary key(user_id,provider,month,currency_code)
);
create table public.monthly_category_summaries (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  month date not null,
  currency_code text not null,
  category_id uuid not null,
  posted_spend_minor numeric not null,
  pending_spend_minor numeric not null,
  transaction_count bigint not null,
  updated_at timestamptz not null default now(),
  primary key(user_id,provider,month,currency_code,category_id),
  foreign key(user_id,provider,month,currency_code)
    references public.monthly_summaries(user_id,provider,month,currency_code) on delete cascade,
  foreign key(user_id,category_id) references public.categories(user_id,id)
);

revoke all on public.budgets,public.budget_lines,public.monthly_summaries,public.monthly_category_summaries
  from public,anon,authenticated,service_role;
grant select on public.budgets,public.budget_lines,public.monthly_summaries,public.monthly_category_summaries
  to authenticated;
alter table public.budgets enable row level security;
alter table public.budget_lines enable row level security;
alter table public.monthly_summaries enable row level security;
alter table public.monthly_category_summaries enable row level security;
create policy "Read own budgets" on public.budgets for select to authenticated using ((select auth.uid())=user_id);
create policy "Read own lines" on public.budget_lines for select to authenticated using ((select auth.uid())=user_id);
create policy "Read own months" on public.monthly_summaries for select to authenticated using ((select auth.uid())=user_id);
create policy "Read own category totals" on public.monthly_category_summaries for select to authenticated using ((select auth.uid())=user_id);

-- Preserve the connected feed and append the owner-controlled exclusion flag.
create or replace view public.connected_ledger with (security_invoker=true) as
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
        where not r.rejected and (r.outgoing_id=t.id or r.incoming_id=t.id)) as review,t.excluded_from_budget
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 left join public.categories c on c.id=t.category_id
 where a.is_active and not a.is_hidden and t.removed_at is null and t.superseded_by is null;

-- Both summary computation and paged drill-down use this exact set of rows.
create view public.budget_entries with (security_invoker=true) as
 select l.*,coalesce(l.category_id,c.id) as budget_category_id
 from public.connected_ledger l
 join public.categories c on c.user_id=l.user_id and c.category_key='uncategorized'
 where not l.excluded_from_budget and (l.flow='expense' or (l.flow='income' and not l.pending));
revoke all on public.budget_entries from public,anon,authenticated,service_role;
grant select on public.budget_entries to authenticated;

create function private.refresh_budget_month(p_user uuid,p_provider text,p_month date)
returns void language plpgsql set search_path='' as $$
begin
  perform 1 from public.profiles where user_id=p_user for update;
  if not found then return; end if;
  -- Replace the entire month, including categories or currencies that became empty.
  delete from public.monthly_summaries where user_id=p_user and provider=p_provider and month=p_month;
  with activity as materialized (
    select currency,flow,budget_category_id,pending,amount::numeric as amount
    from public.budget_entries where user_id=p_user and provider=p_provider
      and date>=p_month and date<p_month+interval '1 month'
  ), totals as (
    insert into public.monthly_summaries(user_id,provider,month,currency_code,income_minor,expense_minor,pending_expense_minor)
      select p_user,p_provider,p_month,currency,
        coalesce(sum(amount) filter(where flow='income'),0),
        coalesce(sum(-amount) filter(where flow='expense' and not pending),0),
        coalesce(sum(-amount) filter(where flow='expense' and pending),0)
      from activity group by currency returning currency_code
  )
  insert into public.monthly_category_summaries(user_id,provider,month,currency_code,category_id,
    posted_spend_minor,pending_spend_minor,transaction_count)
    select p_user,p_provider,p_month,a.currency,a.budget_category_id,
      coalesce(sum(-a.amount) filter(where not a.pending),0),
      coalesce(sum(-a.amount) filter(where a.pending),0),count(*)
    from activity a join totals t on t.currency_code=a.currency where a.flow='expense'
    group by a.currency,a.budget_category_id;
end;
$$;

-- Transition tables capture both sides of date changes and indirect updates from
-- reconciliation, transfer matching and historical rule edits. Batch by month.
create function private.refresh_budget_changes() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  scope record;
begin
  for scope in
    select distinct user_id,provider,date_trunc('month',transaction_date::timestamp)::date as month
    from changed_rows where provider in ('plaid','plaid_sandbox') and cashflow_type in ('income','expense')
      and removed_at is null and superseded_by is null and not excluded_from_budget
    order by 1,2,3
  loop
    perform private.refresh_budget_month(scope.user_id,scope.provider,scope.month);
  end loop;
  return null;
end;
$$;
create trigger budget_insert after insert on public.transactions
  referencing new table as changed_rows for each statement execute function private.refresh_budget_changes();
create trigger budget_delete after delete on public.transactions
  referencing old table as changed_rows for each statement execute function private.refresh_budget_changes();

create function private.refresh_budget_updates() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  scope record;
begin
  for scope in
    with changed as (
      select o.id from old_rows o join new_rows n using(id)
      where (o.transaction_date,o.account_id,o.currency_code,o.amount_minor,o.cashflow_type,o.category_id,
             o.pending,o.removed_at,o.superseded_by,o.excluded_from_budget,o.user_id,o.provider)
        is distinct from
            (n.transaction_date,n.account_id,n.currency_code,n.amount_minor,n.cashflow_type,n.category_id,
             n.pending,n.removed_at,n.superseded_by,n.excluded_from_budget,n.user_id,n.provider)
    ), affected as (
      select o.* from old_rows o join changed using(id)
      union all select n.* from new_rows n join changed using(id)
    )
    select distinct user_id,provider,date_trunc('month',transaction_date::timestamp)::date as month
    from affected where provider in ('plaid','plaid_sandbox') and cashflow_type in ('income','expense')
    order by 1,2,3
  loop
    perform private.refresh_budget_month(scope.user_id,scope.provider,scope.month);
  end loop;
  return null;
end;
$$;
create trigger budget_update after update on public.transactions
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.refresh_budget_updates();

create function private.refresh_account_months() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  m date;
begin
  for m in select distinct date_trunc('month',transaction_date::timestamp)::date
    from public.transactions where account_id=new.id and user_id=new.user_id and provider=new.provider
  loop
    perform private.refresh_budget_month(new.user_id,new.provider,m);
  end loop;
  return null;
end;
$$;
create trigger budget_visibility after update of is_hidden,is_active on public.accounts
  for each row when (new.provider in ('plaid','plaid_sandbox') and
    (old.is_hidden<>new.is_hidden or old.is_active<>new.is_active))
  execute function private.refresh_account_months();

create function private.backfill_budget_months(p_user uuid,p_provider text)
returns void language plpgsql set search_path='' as $$
declare
  m date;
begin
  perform 1 from public.profiles where user_id=p_user for update;
  for m in
    select date_trunc('month',transaction_date::timestamp)::date from public.transactions
      where user_id=p_user and provider=p_provider
    union select month from public.monthly_summaries where user_id=p_user and provider=p_provider
  loop
    perform private.refresh_budget_month(p_user,p_provider,m);
  end loop;
end;
$$;
revoke all on function private.refresh_budget_month(uuid,text,date),private.refresh_budget_changes(),
 private.refresh_budget_updates(),private.refresh_account_months(),private.backfill_budget_months(uuid,text)
 from public,anon,authenticated,service_role;

select private.backfill_budget_months(user_id,provider) from (
  select distinct user_id,provider from public.transactions where provider in ('plaid','plaid_sandbox')
) owners;

-- A single caller-RLS snapshot serves Home and Budget, including empty months,
-- untargeted spending and categories available to the editor. Keep money exact.
create function public.get_budget_month(p_provider text,p_month date default null)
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
  ), lines as (
    select c.id,c.name,c.category_key,l.section,l.sort_order,l.target_minor as target,
      coalesce(a.posted_spend_minor,0) as posted,coalesce(a.pending_spend_minor,0) as pending,
      coalesce(a.transaction_count,0) as entries
    from plan p join public.categories c on c.user_id=p.user_id
      left join public.budget_lines l on l.budget_id=p.id and l.category_id=c.id
      left join public.monthly_category_summaries a on a.user_id=p.user_id and a.provider=p.provider
        and a.month=p.month and a.currency_code=p.currency_code and a.category_id=c.id
  ), allocation as (select coalesce(sum(target),0) as target from lines)
  select jsonb_build_object(
    'month',p.month,'currency',p.currency_code,'version',p.updated_at,
    'canCopy',p.id is null and exists(select 1 from public.budgets b where b.user_id=p.user_id
      and b.provider=p.provider and b.currency_code=p.currency_code and b.month=p.month-interval '1 month'),
    'income',p.income::text,'posted',p.posted::text,'pending',p.pending::text,
    'saved',p.saved::text,'rate',p.savings_rate_bps::text,
    'target',a.target::text,'unallocated',(p.income-a.target)::text,
    'committed',(p.posted+p.pending)::text,
    'progress',case when a.target>0 then round((p.posted+p.pending)*10000/a.target)::text end,
    'categories',(select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'key',category_key,'section',section,'target',target::text,
      'posted',posted::text,'pending',pending::text,'entries',entries,
      'remaining',(target-posted-pending)::text,
      'progress',case when target>0 then round((posted+pending)*10000/target)::text end
    ) order by sort_order,name,id) from lines)
  ) from plan p cross join allocation a
$$;
revoke all on function public.get_budget_month(text,date) from public,anon,authenticated,service_role;
grant execute on function public.get_budget_month(text,date) to authenticated;

-- Only the authenticated Edge Function supplies the owner and environment.
-- One profile lock protects the version check and the full replacement of lines.
create function public.edit_budget(p_user uuid,p_provider text,p_month date,p_currency text,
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
    if not found then return false; end if;
  elsif p_action='save_budget' then
    if jsonb_typeof(p_lines) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_lines)=0 or
      (select count(distinct c.id) from jsonb_array_elements(p_lines) x
       join public.categories c on c.user_id=p_user and c.id::text=x->>'category'
       where x->>'section' in ('Fixed','Flexible','Goals') and jsonb_typeof(x->'target')='string'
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
        from public.budget_lines where budget_id=source_id;
  else
    insert into public.budget_lines(user_id,budget_id,category_id,section,target_minor,sort_order)
      select p_user,plan_id,(line->>'category')::uuid,line->>'section',(line->>'target')::bigint,position
        from jsonb_array_elements(p_lines) with ordinality as lines(line,position);
  end if;
  return true;
end;
$$;
revoke all on function public.edit_budget(uuid,text,date,text,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_budget(uuid,text,date,text,timestamptz,text,jsonb) to service_role;

-- Preserve the existing version/ownership checks and keep older clients compatible.
alter function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) set schema private;
revoke all on function private.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb)
  from public,anon,authenticated,service_role;
create function public.edit_connected_transaction(
  p_user uuid,p_provider text,p_id uuid,p_version timestamptz,p_action text,p_data jsonb
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_action='edit' and p_data ? 'excluded' and jsonb_typeof(p_data->'excluded')<>'boolean'
    then return false; end if;
  if not private.edit_connected_transaction(p_user,p_provider,p_id,p_version,p_action,p_data)
    then return false; end if;
  if p_action='edit' and p_data ? 'excluded' then
    update public.transactions set excluded_from_budget=(p_data->>'excluded')::boolean
      where id=p_id and user_id=p_user and provider=p_provider
        and excluded_from_budget<>(p_data->>'excluded')::boolean;
  end if;
  return true;
end;
$$;
revoke all on function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb) to service_role;
