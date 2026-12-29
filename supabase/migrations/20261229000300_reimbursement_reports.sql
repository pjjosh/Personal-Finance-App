create or replace function private.refresh_budget_month(p_user uuid,p_provider text,p_month date)
returns void language plpgsql set search_path='' as $$
begin
  perform 1 from public.profiles where user_id=p_user for update;
  if not found then return; end if;
  -- Replace the entire month, including categories or currencies that became empty.
  delete from public.monthly_summaries where user_id=p_user and provider=p_provider and month=p_month;
  with activity as materialized (
    select id,currency,flow,budget_category_id,pending,amount::numeric as amount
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
      coalesce(sum(-a.amount) filter(where a.pending),0),count(distinct a.id)
    from activity a join totals t on t.currency_code=a.currency where a.flow='expense'
    group by a.currency,a.budget_category_id;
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
    select c.id,c.name,c.category_key,l.section,l.sort_order,l.target_minor as target,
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
      and b.provider=p.provider and b.currency_code=p.currency_code and b.month=p.month-interval '1 month'),
    'income',p.income::text,'posted',p.posted::text,'pending',p.pending::text,
    'saved',p.saved::text,'rate',p.savings_rate_bps::text,
    'target',a.target::text,'unallocated',(p.income-a.target)::text,
    'committed',(p.posted+p.pending)::text,
    'progress',case when a.target>0 then round((p.posted+p.pending)*10000/a.target)::text end,
    'categories',(select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'key',category_key,'section',section,'target',target::text,
      'posted',posted::text,'pending',pending::text,'entries',entries,
      'gross',gross::text,'refunds',refunds::text,'offsets',offsets::text,
      'remaining',(target-posted-pending)::text,
      'progress',case when target>0 then round((posted+pending)*10000/target)::text end
    ) order by sort_order,name,id) from lines)
  ) from plan p cross join allocation a cross join unresolved u
$$;

-- One caller-RLS snapshot, including the open month. No history is written by this report.
create or replace function public.get_insights(p_provider text, p_months integer default 6)
returns jsonb language sql stable security invoker set search_path='' as $$
  with scope as (
    select user_id, p_provider as provider, currency_code,
      (now() at time zone timezone)::date as today,
      date_trunc('month',now() at time zone timezone)::date as current_start
    from public.profiles
    where user_id=(select auth.uid()) and p_provider in ('plaid','plaid_sandbox') and p_months in (3,6,12)
  ), months as (
    select d.month, m.income_minor, m.expense_minor, m.saved_minor, m.savings_rate_bps,
      -- A pending-only month has a summary too. Check the ledger only for ambiguous zeros.
      case when m.month is null then false
        when m.income_minor<>0 or m.expense_minor<>0 then true
        else exists (
          select from public.budget_entries e
          where e.user_id=s.user_id and e.provider=s.provider and e.currency=s.currency_code
            and not e.pending and e.date>=d.month and e.date<d.month+interval '1 month'
        ) end as observed
    from scope s
    cross join lateral (
      select (s.current_start-make_interval(months=>i))::date as month
      from generate_series(0,case when p_months in (3,6,12) then p_months-1 end) i
    ) d
    left join public.monthly_summaries m on m.user_id=s.user_id and m.provider=s.provider
      and m.currency_code=s.currency_code and m.month=d.month
  ), categories as (
    -- Include categories present on just one side, even without a budget target.
    select c.id, c.name,
      coalesce(sum(a.posted_spend_minor) filter (where a.month=s.current_start-interval '2 months'),0) as previous,
      coalesce(sum(a.posted_spend_minor) filter (where a.month=s.current_start-interval '1 month'),0) as latest
    from scope s join public.monthly_category_summaries a
      on a.user_id=s.user_id and a.provider=s.provider and a.currency_code=s.currency_code
      and a.month>=s.current_start-interval '2 months' and a.month<s.current_start
    join public.categories c on c.id=a.category_id and c.user_id=s.user_id
    group by c.id,c.name
  ), payments as (
    -- Use posted charges, never forecast amounts. Allow an earlier baseline for annual bills.
    select r.id,r.name,r.account,p.dates[1] as latest_date,p.dates[2] as previous_date,
      p.amounts[1] as latest,p.amounts[2] as previous
    from scope s join public.connected_recurring r
      on r.user_id=s.user_id and r.provider=s.provider and r.currency=s.currency_code
    cross join lateral (
      select array_agg(x.date order by x.date desc,x.id desc) as dates,
        array_agg(-x.amount::numeric order by x.date desc,x.id desc) as amounts
      from (
        select o.id,o.date,o.amount from public.recurring_occurrences o
        where o.stream_id=r.id and o.user_id=s.user_id and o.provider=s.provider and o.currency=s.currency_code
          and o.flow='expense' and o.amount::numeric<0 and not o.pending
          and not o.is_excluded and not o.excluded_from_budget
          and o.date between s.current_start-make_interval(months=>p_months+12) and s.today
        order by o.date desc,o.id desc limit 2
      ) x
    ) p
    where r.status='confirmed' and r.flow='expense'
      and p.dates[1]>=s.current_start-make_interval(months=>p_months-1)
      and p.amounts[1]<>p.amounts[2]
    order by latest_date desc,r.id limit 20
  )
  select jsonb_build_object(
    'unresolvedCount',(select count(*) from public.connected_ledger l
      where l.provider=s.provider and l.user_id=s.user_id and l.currency=s.currency_code
      and not l.pending and not l.excluded_from_budget and l.unresolved_minor::numeric>0
      and l.date>=(select min(month) from months) and l.date<s.current_start+interval '1 month'),
    'offsets',(select coalesce(sum(b.amount::numeric),0)::text from public.budget_entries b
      where b.user_id=s.user_id and b.provider=s.provider and b.currency=s.currency_code
      and b.portion_kind in ('linked_expense','category_only')
      and b.date>=(select min(month) from months) and b.date<s.current_start+interval '1 month'),
    'today',s.today,'currency',s.currency_code,
    'months',(select jsonb_agg(jsonb_build_object('month',month,
      'totals',case when observed then jsonb_build_object(
        'income',income_minor::text,'posted',expense_minor::text,
        'saved',saved_minor::text,'rate',savings_rate_bps::text) end
    ) order by month) from months),
    'categories',case when (select count(*) from months where observed
      and month>=s.current_start-interval '2 months' and month<s.current_start)=2 then
      coalesce((select jsonb_agg(jsonb_build_object(
        'id',id,'name',name,'previous',previous::text,'latest',latest::text
      ) order by abs(latest-previous) desc,name,id) from categories where latest<>previous),'[]'::jsonb) end,
    'recurring',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'account',account,'previousDate',previous_date,'latestDate',latest_date,
      'previous',previous::text,'latest',latest::text
    ) order by latest_date desc,id) from payments),'[]'::jsonb)
  ) from scope s
$$;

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
        cashflow_type,cashflow_source,payment_channel,is_transfer,transfer_group_id,transfer_conflict,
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
