-- One caller-RLS snapshot, including the open month. No history is written by this report.
create function public.get_insights(p_provider text, p_months integer default 6)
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
revoke all on function public.get_insights(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.get_insights(text,integer) to authenticated;
