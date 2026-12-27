-- Require consecutive observations. Prefer the anchor with the least total
-- date error. Exact ties favor a fortnightly schedule over twice a month.
create function private.recurring_pattern(days date[],amounts bigint[])
returns table(frequency text,anchor date) language sql immutable set search_path='' as $$
  with choices as (
    select f,a from (values ('weekly',3,1),('biweekly',3,2),('semimonthly',4,2),
      ('monthly',3,3),('quarterly',3,3),('annual',2,3)) as cadence(f,minimum_days,tolerance)
    cross join lateral generate_series(1,least(6,cardinality(days))) j
    cross join lateral (select days[j] a) seed
    cross join lateral generate_subscripts(days,1) k
    where cardinality(days)>=minimum_days and
      (select max(abs(m::numeric))<=min(abs(m::numeric))*case when f='annual' then 1.05 else 1.6 end
        from unnest(amounts) m)
    group by f,tolerance,a,j
    having max(abs(days[k]-public.recurring_date(a,f,j-k)))<=tolerance
    order by sum(abs(days[k]-public.recurring_date(a,f,j-k))),f,j limit 1
  ) select * from choices
$$;

-- Keep a stable stream id and explicit exclusions even if an import retracts
-- all evidence. Only revise the version when the projection actually changes.
create function private.measure_recurring(p_account uuid) returns void language sql set search_path='' as $$
  with observations as (
    select s.id,t.transaction_date as day,t.amount_minor,
      row_number() over(partition by s.id order by t.transaction_date desc,t.id) pos
    from public.recurring_streams s
    join public.recurring_stream_transactions m on m.stream_id=s.id and not m.is_excluded
    join public.transactions t on t.id=m.transaction_id
    where s.account_id=p_account
  ), stats as (
    select s.id,min(o.day) first_day,max(o.day) last_day,count(o.day)::integer n,
      coalesce(percentile_disc(0.5) within group(order by o.amount_minor) filter(where o.pos<=3),
        s.expected_amount_minor) amount
    from public.recurring_streams s left join observations o on o.id=s.id
    where s.account_id=p_account group by s.id
  ), schedules as (
    select b.*,coalesce(s.override_anchor,s.anchor_date) anchor,coalesce(s.frequency_override,s.detected_frequency) f
    from stats b join public.recurring_streams s using(id)
  ), projected as (
    select b.*,step,public.recurring_date(anchor,f,step) next_day
    from schedules b cross join lateral (select private.recurring_slot(anchor,f,b.last_day)+1 step) projection
  )
  update public.recurring_streams s set first_observed_date=b.first_day,last_observed_date=b.last_day,
    occurrence_count=b.n,expected_amount_minor=b.amount,next_expected_date=b.next_day,next_step=b.step,updated_at=clock_timestamp()
  from projected b where s.id=b.id and
    (s.first_observed_date,s.last_observed_date,s.occurrence_count,s.expected_amount_minor,s.next_expected_date,s.next_step)
      is distinct from (b.first_day,b.last_day,b.n,b.amount,b.next_day,b.step)
$$;

create function private.extend_recurring(p_account uuid) returns void language sql set search_path='' as $$
  -- Continue existing streams (including dismissals) before looking for new
  -- ones. A slot can accept only one charge. Avoid ties between subscriptions.
  with matches as (
    select t.id,t.user_id,t.provider,s.id stream_id,t.day,t.amount_minor,coalesce(s.override_anchor,s.anchor_date) anchor_date,f,
      private.recurring_slot(coalesce(s.override_anchor,s.anchor_date),f,t.day) slot,
      abs(t.amount_minor::numeric-s.expected_amount_minor) amount_error
    from private.recurring_evidence t join public.recurring_streams s
      on s.account_id=t.account_id and s.match_key=t.match_key and s.currency_code=t.currency_code and s.flow=t.flow
    cross join lateral (select coalesce(s.frequency_override,s.detected_frequency) f) effective
    where t.account_id=p_account and not exists (
      select from public.recurring_stream_transactions m where m.transaction_id=t.id)
      and abs(t.amount_minor::numeric-s.expected_amount_minor)<=abs(s.expected_amount_minor::numeric)*0.5
  ), occupied as materialized (
    select m.stream_id,private.recurring_slot(x.anchor_date,x.f,m.matched_date) slot
    from (select distinct stream_id,anchor_date,f from matches) x
    join public.recurring_stream_transactions m using(stream_id) where not m.is_excluded
  ), aligned as (
    select x.*,abs(x.day-public.recurring_date(anchor_date,f,slot)) drift from matches x
    where not exists (select from occupied o where o.stream_id=x.stream_id and o.slot=x.slot)
  ), ranked as (
    select *,rank() over(partition by id order by amount_error,drift) preference,
      rank() over(partition by stream_id,slot order by amount_error,drift) best
    from aligned where drift<=case f when 'weekly' then 1 when 'biweekly' then 2 else 3 end
  ), unambiguous as (
    select *,count(*) over(partition by id) streams,count(*) over(partition by stream_id,slot) charges
    from ranked where preference=1 and best=1
  )
  insert into public.recurring_stream_transactions(user_id,provider,stream_id,transaction_id,matched_date,matched_amount_minor)
    select user_id,provider,stream_id,id,day,amount_minor from unambiguous where streams=1 and charges=1;
$$;

create function private.refresh_recurring_account(p_account uuid) returns void
language plpgsql set search_path='' as $$
declare
  batch record;
  stream uuid;
  created boolean := false;
begin
  -- A correction can invalidate a former association. Exclusions are durable.
  delete from public.recurring_stream_transactions m using public.recurring_streams s
    where s.account_id=p_account and m.stream_id=s.id and not m.is_excluded
    and not exists (select from private.recurring_evidence t
      where t.id=m.transaction_id and t.account_id=s.account_id and t.currency_code=s.currency_code
        and t.flow=s.flow and t.match_key=s.match_key
        and t.day=m.matched_date and t.amount_minor=m.matched_amount_minor);

  -- Three twice-monthly checks can resemble a fortnightly schedule. Revisit
  -- that initial fit when a fourth check supplies both calendar positions.
  with samples as (
    select s.id,(array_agg(t.day order by t.day desc,t.id))[1:12] days,
      (array_agg(t.amount_minor order by t.day desc,t.id))[1:12] amounts
    from public.recurring_streams s join private.recurring_evidence t on t.account_id=s.account_id
      and t.match_key=s.match_key and t.currency_code=s.currency_code and t.flow=s.flow
    left join public.recurring_stream_transactions m on m.transaction_id=t.id
    where s.account_id=p_account and s.detected_frequency='biweekly'
      and (m.stream_id is null or (m.stream_id=s.id and not m.is_excluded))
    group by s.id having count(*)>=4
  )
  update public.recurring_streams s set detected_frequency=p.frequency,anchor_date=p.anchor,updated_at=clock_timestamp()
    from samples b cross join lateral private.recurring_pattern(b.days,b.amounts) p
    where s.id=b.id and p.frequency='semimonthly';

  perform private.extend_recurring(p_account);

  -- Fit up to twelve recent dates using both the combined series and
  -- fixed-price groups to distinguish separate plans at a single merchant.
  for batch in
    with available as (
      select t.* from private.recurring_evidence t where t.account_id=p_account
        and not exists(select from public.recurring_stream_transactions m where m.transaction_id=t.id)
    ), groups as (
      select user_id,provider,currency_code,flow,match_key,grouping(amount_minor) combined,
        (array_agg(day order by day desc,id))[1:12] days,
        (array_agg(amount_minor order by day desc,id))[1:12] amounts,
        (array_agg(id order by day desc,id))[1:12] ids,
        (array_agg(label order by day desc,id))[1] label
      from available group by user_id,provider,currency_code,flow,match_key,grouping sets ((),(amount_minor))
      having count(*)>=2
    ), fits as materialized (
      select g.*,p.* from groups g cross join lateral private.recurring_pattern(g.days,g.amounts) p
    )
    -- Two overlapping fixed-price series can look like a single variable
    -- semimonthly charge. A sequential price increase stays in one stream.
    select x.* from fits x where x.combined=0 or not exists (
      select from fits a join fits b using(match_key,currency_code,flow)
      where a.match_key=x.match_key and a.currency_code=x.currency_code and a.flow=x.flow
        and a.combined=0 and b.combined=0 and a.amounts[1]<b.amounts[1]
        and a.days[1]>=b.days[cardinality(b.days)] and b.days[1]>=a.days[cardinality(a.days)]
    )
    order by combined desc,match_key,ids
  loop
    if exists(select from public.recurring_stream_transactions where transaction_id=any(batch.ids)) then continue; end if;
    created := true;
    insert into public.recurring_streams(user_id,provider,account_id,currency_code,flow,match_key,
      detected_name,detected_frequency,anchor_date,expected_amount_minor)
      values(batch.user_id,batch.provider,p_account,batch.currency_code,batch.flow,batch.match_key,
        batch.label,batch.frequency,batch.anchor,batch.amounts[1]) returning id into stream;
    insert into public.recurring_stream_transactions(user_id,provider,stream_id,transaction_id,matched_date,matched_amount_minor)
      select batch.user_id,batch.provider,stream,i,d,a from unnest(batch.ids,batch.days,batch.amounts) x(i,d,a);
  end loop;
  -- Attach older aligned history in this same pass, including histories
  -- longer than the twelve most recent observations used for fitting.
  if created then perform private.extend_recurring(p_account); end if;
  perform private.measure_recurring(p_account);
end;
$$;

-- Preserve both transaction-sync entry points and the existing owner lock.
create or replace function private.refresh_ledger(p_user uuid,p_provider text,p_ids uuid[],previous_amounts numeric[] default '{}')
returns void language plpgsql set search_path='' as $$
declare
  affected uuid[];
  magnitudes numeric[];
  account uuid;
begin
  if coalesce(cardinality(p_ids),0)=0 then return; end if;
  affected := private.reconcile_pending(p_user,p_provider,p_ids);
  select array_agg(distinct abs(amount_minor::numeric)) into magnitudes from public.transactions
    where user_id=p_user and provider=p_provider and id=any(affected);
  select array_agg(id) into affected from public.transactions
    where user_id=p_user and provider=p_provider and abs(amount_minor::numeric)=any(magnitudes || previous_amounts);
  perform private.classify_transactions(p_user,p_provider,affected);
  perform private.match_transfers(p_user,p_provider,affected);
  for account in
    select distinct account_id from public.transactions
      where user_id=p_user and provider=p_provider and id=any(affected)
    union
    select s.account_id from public.recurring_stream_transactions m join public.recurring_streams s on s.id=m.stream_id
      where m.user_id=p_user and m.provider=p_provider and m.transaction_id=any(affected)
  loop
    perform private.refresh_recurring_account(account);
  end loop;
end;
$$;

create function private.backfill_recurring(p_user uuid,p_provider text) returns integer
language plpgsql set search_path='' as $$
declare account uuid;
begin
  perform 1 from public.profiles where user_id=p_user for update;
  for account in select id from public.accounts where user_id=p_user and provider=p_provider and type<>'investment'
  loop
    perform private.refresh_recurring_account(account);
  end loop;
  return (select count(*) from public.recurring_streams where user_id=p_user and provider=p_provider);
end;
$$;
revoke all on function private.recurring_pattern(date[],bigint[]),private.measure_recurring(uuid),private.extend_recurring(uuid),
  private.refresh_recurring_account(uuid),private.backfill_recurring(uuid,text) from public,anon,authenticated,service_role;
select private.backfill_recurring(user_id,provider) from
  (select distinct user_id,provider from public.accounts where provider in ('plaid','plaid_sandbox')) scopes;
