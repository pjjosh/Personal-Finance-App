-- Visibility follows the account at read time. A hidden account keeps its
-- owner's decisions and becomes visible again without a detection job.
create view public.connected_recurring with (security_invoker=true) as
  select s.user_id,s.provider,s.id,s.status,s.flow,s.account_id,coalesce(nullif(a.nickname,''),a.name) account,
    coalesce(s.name_override,s.detected_name) name,s.name_override,s.detected_name,
    coalesce(s.frequency_override,s.detected_frequency) frequency,s.frequency_override,s.detected_frequency,
    s.expected_amount_minor::text amount,s.currency_code currency,s.first_observed_date,s.last_observed_date,
    s.next_expected_date,s.occurrence_count,s.updated_at,
    s.occurrence_count>=case s.detected_frequency when 'annual' then 2 when 'semimonthly' then 4 else 3 end
      or s.frequency_override is not null
      or exists(select from public.recurring_stream_transactions m where m.stream_id=s.id and m.is_excluded) as supported,
    (now() at time zone p.timezone)::date today
  from public.recurring_streams s join public.accounts a on a.id=s.account_id
  join public.profiles p on p.user_id=s.user_id
  where a.is_active and not a.is_hidden;

create view public.recurring_occurrences with (security_invoker=true) as
  select m.stream_id,m.is_excluded,l.* from public.recurring_stream_transactions m
    join public.connected_ledger l on l.id=m.transaction_id
    join public.connected_recurring s on s.id=m.stream_id and s.account_id=l.account_id;
-- Offer manual creation only for eligible posted entries, including those
-- with no automatic suggestion. A membership may outlive a suppressed candidate.
create view public.recurring_options with (security_invoker=true) as
 select l.id,l.user_id,l.provider,m.stream_id,s.status,m.is_excluded
 from public.connected_ledger l join public.accounts a on a.id=l.account_id
 left join public.recurring_stream_transactions m on m.transaction_id=l.id
 left join public.recurring_streams s on s.id=m.stream_id
 where not l.pending and not l.transfer_conflict and a.type<>'investment'
   and coalesce(nullif(trim(l.original_merchant),''),nullif(trim(l.description),'')) is not null
   and ((l.flow in ('expense','transfer') and l.amount::bigint<0) or (l.flow='income' and l.amount::bigint>0))
   and not exists(select from public.transfer_candidates c where not c.rejected and (c.outgoing_id=l.id or c.incoming_id=l.id));
revoke all on public.connected_recurring,public.recurring_occurrences,public.recurring_options from public,anon,authenticated,service_role;
grant select on public.connected_recurring,public.recurring_occurrences,public.recurring_options to authenticated;

-- Never roll a missed bill forward indefinitely. Allow a short posting delay.
-- Six slots cover a weekly series even when the first slot is slightly overdue.
create function public.get_recurring_overview(p_provider text,p_page integer default 0,p_size integer default 25)
returns jsonb language sql stable security invoker set search_path='' as $$
  with streams as (
    select * from public.connected_recurring where user_id=auth.uid() and provider=p_provider
  ), forecast as (
    select s.id,s.name,s.flow,s.account,s.amount,s.currency,s.frequency,d.due,
      exists(select from public.transactions t where t.user_id=s.user_id and t.provider=s.provider
        and t.account_id=s.account_id and t.pending and t.removed_at is null and t.superseded_by is null
        and t.currency_code=s.currency and t.amount_minor=r.expected_amount_minor
        and t.transaction_date between d.due-3 and d.due+3
        and lower(trim(regexp_replace(coalesce(nullif(trim(t.merchant_name_clean),''),
          nullif(trim(t.merchant_name_raw),''),t.description_raw),'[[:space:]]+',' ','g')))=r.match_key) pending
    from streams s join public.recurring_streams r on r.id=s.id
    cross join generate_series(0,5) step
    cross join lateral (select public.recurring_date(coalesce(r.override_anchor,r.anchor_date),s.frequency,r.next_step+step) due) d
    where s.status='confirmed' and s.next_expected_date>=s.today-3 and d.due between s.today and s.today+29
    order by d.due,s.id limit greatest(1,least(p_size,25))+1 offset greatest(0,p_page)::bigint*greatest(1,least(p_size,25))
  )
  select jsonb_build_object('candidates',(select count(*) from streams where status='candidate' and supported),
    'items',coalesce((select jsonb_agg(to_jsonb(f) order by due,id) from forecast f),'[]'::jsonb))
$$;
revoke all on function public.get_recurring_overview(text,integer,integer) from public,anon;
grant execute on function public.get_recurring_overview(text,integer,integer) to authenticated;

-- Only the authenticated Edge Function supplies the owner and provider.
create function public.edit_recurring(p_user uuid,p_provider text,p_id uuid,p_version timestamptz,
  p_action text,p_data jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare
  s public.recurring_streams%rowtype;
  t private.recurring_evidence%rowtype;
  freq text:=p_data->>'frequency';
  label text:=nullif(trim(p_data->>'name'),'');
begin
  perform 1 from public.profiles where user_id=p_user for update;
  if not found or length(label)>160 or freq not in ('weekly','biweekly','semimonthly','monthly','quarterly','annual')
    then return false; end if;
  if p_action='create_from_transaction' then
    select e.* into t from private.recurring_evidence e join public.transactions l on l.id=e.id
      join public.accounts a on a.id=e.account_id
      where e.id=p_id and e.user_id=p_user and e.provider=p_provider and l.updated_at=p_version
        and a.is_active and not a.is_hidden;
    if not found or freq is null or exists(select from public.recurring_stream_transactions where transaction_id=p_id)
      then return false; end if;
    insert into public.recurring_streams(user_id,provider,account_id,flow,currency_code,match_key,detected_name,
      frequency_override,anchor_date,expected_amount_minor,status)
    values(p_user,p_provider,t.account_id,t.flow,t.currency_code,t.match_key,t.label,freq,t.day,t.amount_minor,'confirmed')
    returning * into s;
    insert into public.recurring_stream_transactions(user_id,provider,stream_id,transaction_id,matched_date,matched_amount_minor)
      values(p_user,p_provider,s.id,p_id,t.day,t.amount_minor);
    perform private.refresh_recurring_account(s.account_id);
    return true;
  end if;
  select r.* into s from public.recurring_streams r join public.accounts a on a.id=r.account_id
    where r.user_id=p_user and r.provider=p_provider and r.id=p_id and r.updated_at=p_version
      and a.is_active and not a.is_hidden;
  if not found then return false; end if;
  if p_action='edit' then
    if freq is null and s.detected_frequency is null then return false; end if;
    update public.recurring_streams set name_override=label,frequency_override=freq,
      override_anchor=case when freq is null then null when freq=s.frequency_override then s.override_anchor
        else s.last_observed_date end,updated_at=clock_timestamp()
      where id=s.id;
  elsif p_action in ('exclude_transaction','restore_transaction') then
    update public.recurring_stream_transactions m set is_excluded=(p_action='exclude_transaction'),
      matched_date=l.transaction_date,matched_amount_minor=l.amount_minor from public.transactions l
      where m.transaction_id=l.id and m.stream_id=s.id and m.transaction_id=(p_data->>'transaction')::uuid
        and m.is_excluded=(p_action='restore_transaction')
        and exists(select from private.recurring_evidence e where e.id=m.transaction_id and e.account_id=s.account_id
          and e.match_key=s.match_key and e.flow=s.flow and e.currency_code=s.currency_code);
    if not found then return false; end if;
    update public.recurring_streams set updated_at=clock_timestamp() where id=s.id;
  elsif (p_action='confirm' and s.status='candidate' and s.occurrence_count>0)
    or (p_action='dismiss' and s.status<>'dismissed') or (p_action='restore' and s.status='dismissed') then
    update public.recurring_streams set status=case p_action when 'confirm' then 'confirmed'
      when 'dismiss' then 'dismissed' else 'candidate' end, updated_at=clock_timestamp() where id=s.id;
  else
    return false;
  end if;
  perform private.measure_recurring(s.account_id);
  return true;
end;
$$;
revoke all on function public.edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.edit_recurring(uuid,text,uuid,timestamptz,text,jsonb) to service_role;
