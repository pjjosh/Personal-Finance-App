-- A single caller-RLS read gives the chart and summary the same account set.
-- Individual account charts use the account currency. Aggregates use the profile currency.
create function public.get_net_worth(p_provider text,p_range text default '1M',p_account uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with profile as (
    select user_id,currency_code,(now() at time zone timezone)::date today
    from public.profiles where user_id=auth.uid() and p_provider in ('plaid','plaid_sandbox')
      and p_range in ('1M','3M','6M','1Y','All')
  ), scope as (
    select a.id,a.current_balance_minor,a.currency_code,coalesce(a.balance_as_of,a.balance_observed_at) freshness
    from public.accounts a join profile p using(user_id)
    where a.provider=p_provider and a.is_active and not a.is_hidden and (p_account is null or a.id=p_account)
  ), settings as (
    select p.user_id,p.today,case when p_account is null then p.currency_code
      else coalesce((select currency_code from scope),
        (select b.currency_code from public.balance_snapshots b join scope a on a.id=b.account_id
          where b.user_id=p.user_id and b.provider=p_provider order by snapshot_date desc limit 1)) end currency,
      case p_range when '1M' then (today-interval '1 month')::date
        when '3M' then (today-interval '3 months')::date when '6M' then (today-interval '6 months')::date
        when '1Y' then (today-interval '1 year')::date else '-infinity'::date end since
    from profile p
  ), balances as (
    select case when a.currency_code=s.currency then a.current_balance_minor end amount,a.freshness
    from scope a cross join settings s
  ), totals as (
    select count(*) accounts,count(amount) included,sum(amount)::text total,
      sum(greatest(amount,0))::text assets,sum(least(amount,0))::text liabilities,
      case when count(amount)=count(freshness) filter(where amount is not null)
        then min(freshness) filter(where amount is not null) end oldest
    from balances
  ), daily as (
    select b.snapshot_date as day,sum(b.balance_minor)::text amount,count(*) included,
      array_agg(b.account_id order by b.account_id) contributors
    from public.balance_snapshots b join scope a on a.id=b.account_id cross join settings s
    where b.user_id=s.user_id and b.provider=p_provider and b.currency_code=s.currency
      and b.snapshot_date between s.since and s.today
    group by b.snapshot_date
  ), ranked as (
    select *,row_number() over(order by day) n,count(*) over() days,
      day - lag(day) over(order by day) > 1
        or contributors <> lag(contributors) over(order by day) as gap from daily
  ), sampled as (
    -- Bound long ranges while retaining both endpoints and marking missing days.
    select *,sum(case when gap then 1 else 0 end) over(order by day) segment
    from ranked
  )
  select jsonb_build_object('currency',s.currency,'accounts',t.accounts,'included',t.included,
    'total',t.total,'assets',t.assets,'liabilities',t.liabilities,'oldest',t.oldest,
    'points',coalesce((select jsonb_agg(jsonb_build_object('date',day,'amount',amount,
      'included',included,'segment',segment) order by day) from sampled
      where (n-1) % ((days+365)/366)=0 or n=days),'[]'::jsonb))
  from totals t cross join settings s where p_account is null or t.accounts=1;
$$;
revoke all on function public.get_net_worth(text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_net_worth(text,text,uuid) to authenticated;
