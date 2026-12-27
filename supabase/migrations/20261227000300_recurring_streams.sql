-- All recurring state is separate from the ledger, including negative decisions.
create table public.recurring_streams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('plaid','plaid_sandbox')),
  account_id uuid not null,
  currency_code text not null,
  flow text not null check (flow in ('expense','income','transfer')),
  match_key text not null check (match_key<>''),
  detected_name text not null,
  name_override text check (length(name_override) between 1 and 160),
  status text not null default 'candidate' check (status in ('candidate','confirmed','dismissed')),
  detected_frequency text check (detected_frequency in ('weekly','biweekly','semimonthly','monthly','quarterly','annual')),
  frequency_override text check (frequency_override in ('weekly','biweekly','semimonthly','monthly','quarterly','annual')),
  anchor_date date not null,
  override_anchor date,
  expected_amount_minor bigint not null,
  first_observed_date date,
  last_observed_date date,
  next_expected_date date,
  next_step integer,
  occurrence_count integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (coalesce(frequency_override,detected_frequency) is not null),
  unique(user_id,provider,id),
  foreign key(user_id,provider,account_id) references public.accounts(user_id,provider,id)
);
create index recurring_next on public.recurring_streams(user_id,provider,status,next_expected_date);
create index recurring_account on public.recurring_streams(account_id);

create table public.recurring_stream_transactions (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  transaction_id uuid primary key,
  stream_id uuid not null,
  matched_date date not null,
  matched_amount_minor bigint not null,
  is_excluded boolean not null default false,
  foreign key(user_id,provider,stream_id) references public.recurring_streams(user_id,provider,id) on delete cascade,
  foreign key(user_id,provider,transaction_id) references public.transactions(user_id,provider,id) on delete cascade
);
create index recurring_members on public.recurring_stream_transactions(stream_id);
alter table public.recurring_streams enable row level security;
alter table public.recurring_stream_transactions enable row level security;
revoke all on public.recurring_streams,public.recurring_stream_transactions from public,anon,authenticated,service_role;
grant select on public.recurring_streams,public.recurring_stream_transactions to authenticated;
create policy read_own_streams on public.recurring_streams for select to authenticated using (user_id=(select auth.uid()));
create policy read_own_members on public.recurring_stream_transactions for select to authenticated using (user_id=(select auth.uid()));

-- Always project from the original calendar anchor so a short February cannot
-- permanently shift a subscription. Semi-monthly pay uses two calendar slots.
create function public.recurring_date(p_anchor date,p_frequency text,p_step integer)
returns date language plpgsql immutable strict set search_path='' as $$
declare
  d integer := extract(day from p_anchor);
  month_start date := p_anchor-d+1;
  target date;
  slot integer;
begin
  if p_frequency='weekly' then return p_anchor+7*p_step; end if;
  if p_frequency='biweekly' then return p_anchor+14*p_step; end if;
  if p_frequency='semimonthly' then
    slot := p_step+case when d>15 then 1 else 0 end;
    target := (month_start+make_interval(months=>floor(slot/2.0)::int))::date;
    d := case when d>=28 then 15 when d>15 then d-15 else d end;
    if mod(slot,2)<>0 then d := case when d=15 then 31 else d+15 end; end if;
  else
    target := (month_start+make_interval(months=>p_step * case p_frequency
      when 'monthly' then 1 when 'quarterly' then 3 when 'annual' then 12 end))::date;
    if p_anchor=(month_start+interval '1 month - 1 day')::date then d:=31; end if;
  end if;
  return least(target+d-1,(target+interval '1 month - 1 day')::date);
end;
$$;
revoke all on function public.recurring_date(date,text,integer) from public,anon;
grant execute on function public.recurring_date(date,text,integer) to authenticated;

-- Approximate ordinal for an observed date. Check neighboring slots too for
-- weekends and month boundaries. The ordinal identifies duplicates.
create function private.recurring_slot(p_anchor date,p_frequency text,p_day date)
returns integer language sql immutable strict set search_path='' as $$
  with delta as (
    select (extract(year from p_day)-extract(year from p_anchor))*12+
      extract(month from p_day)-extract(month from p_anchor) as months
  ), estimate as (
    select case p_frequency when 'weekly' then (p_day-p_anchor)/7
      when 'biweekly' then (p_day-p_anchor)/14 when 'monthly' then months
      when 'quarterly' then months/3 when 'annual' then months/12
      when 'semimonthly' then months*2+(extract(day from p_day)>15)::int-(extract(day from p_anchor)>15)::int
    end::integer n from delta
  )
  select i from estimate cross join lateral generate_series(n-1,n+1) i
  order by abs(public.recurring_date(p_anchor,p_frequency,i)-p_day),i limit 1
$$;

-- Match on original merchant/description only. Only outgoing transfers can
-- generate reminders, even when both legs of a payment are present.
create view private.recurring_evidence as
 select t.user_id,t.provider,t.account_id,t.id,t.currency_code,t.cashflow_type flow,
   t.transaction_date as day,t.amount_minor,
   n.label,private.normal_text(n.label) match_key
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 cross join lateral (select coalesce(nullif(trim(t.merchant_name_clean),''),nullif(trim(t.merchant_name_raw),''),
   nullif(trim(t.description_raw),'')) label) n
 where t.removed_at is null and t.superseded_by is null and not t.pending and not t.transfer_conflict
   and a.type<>'investment' and private.normal_text(n.label)<>''
   and ((t.cashflow_type in ('expense','transfer') and t.amount_minor<0)
     or (t.cashflow_type='income' and t.amount_minor>0))
   and not exists (select from public.transfer_candidates c
     where not c.rejected and (c.outgoing_id=t.id or c.incoming_id=t.id));
revoke all on private.recurring_evidence from public,anon,authenticated,service_role;
revoke all on function private.recurring_slot(date,text,date) from public,anon,authenticated,service_role;
