-- A channel describes transport only. Capture it independently of any manual flow.
alter table public.transactions add column payment_channel text
  check (payment_channel in ('venmo','zelle','zelle_conflict'));
create index peer_payments_by_date on public.transactions(user_id,provider,transaction_date,id)
  where payment_channel is not null and removed_at is null and superseded_by is null;

create function private.payment_channel(institution text,description text,amount bigint)
returns text language sql immutable set search_path='' as $$
  select case
    when institution='ins_132083' then 'venmo'
    when institution='ins_56' and d like 'zelle payment from %'
      then case when amount>0 then 'zelle' else 'zelle_conflict' end
    when institution='ins_56' and d like 'zelle payment to %'
      then case when amount<0 then 'zelle' else 'zelle_conflict' end
  end from (select private.normal_text(description) d) n
$$;
revoke all on function private.payment_channel(text,text,bigint) from public,anon,authenticated,service_role;

-- A correction to a known movement can invalidate a previous decision.
-- Do not infer that a separate refund belongs to a particular charge.
create function private.payment_reversal(t public.transactions)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(t.provider_category_detailed,'') like '%PAYMENT_REVERSAL%'
    or (coalesce(t.description_raw,'')||' '||coalesce(t.merchant_name_raw,'')) ~*
      '\m(returned payment|payment returned|payment reversal|reversed payment|chargeback)\M'
$$;
revoke all on function private.payment_reversal(public.transactions) from public,anon,service_role;
grant execute on function private.payment_reversal(public.transactions) to authenticated;

create or replace function private.classify_transactions(p_user uuid,p_provider text,p_ids uuid[],categories_only boolean default false)
returns void language sql set search_path='' as $$
  with scope as materialized (
    select exists(select from public.institutions where user_id=p_user and provider=p_provider
      and provider_institution_id='ins_132083') wallet_connected
  ), resolved as (
    select t.id, r.id rule_id, coalesce(r.category_id,c.id,fallback.id) category_id,
      case when r.id is not null then 'rule' when c.id is not null then 'provider' else 'fallback' end category_source,
      ch.channel,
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
    left join lateral (
      select cr.id,cr.category_id from public.category_rules cr
      where cr.user_id=t.user_id and cr.provider=t.provider and cr.is_active
        and case cr.rule_type
          when 'account' then t.account_id=cr.account_id
          when 'merchant_exact' then private.normal_text(coalesce(t.merchant_name_clean,t.merchant_name_raw))=cr.match_value
          when 'merchant_contains' then strpos(private.normal_text(coalesce(t.merchant_name_clean,t.merchant_name_raw)),cr.match_value)>0
          when 'description_contains' then strpos(private.normal_text(t.description_raw),cr.match_value)>0
        end
      order by cr.priority, cr.created_at, cr.id limit 1
    ) r on true
    where t.user_id=p_user and t.provider=p_provider and t.id=any(p_ids)
      and t.removed_at is null and t.superseded_by is null
  )
  update public.transactions t set
    payment_channel=case when categories_only then t.payment_channel else x.channel end,
    category_id=case when t.category_source='manual' then t.category_id else x.category_id end,
    category_source=case when t.category_source='manual' then 'manual' else x.category_source end,
    category_rule_id=case when t.category_source='manual' then null else x.rule_id end,
    cashflow_type=case when categories_only or t.cashflow_source='manual' then t.cashflow_type else x.flow end,
    cashflow_source=case when categories_only or t.cashflow_source='manual' then t.cashflow_source else x.evidence end,
    transfer_group_id=case when categories_only or t.cashflow_source='manual' then t.transfer_group_id end
  from resolved x where t.id=x.id
$$;

create or replace view public.connected_ledger with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.account_id,coalesce(nullif(a.nickname,''),a.name) account,
   t.transaction_date as date,t.amount_minor::text amount,t.currency_code currency,t.pending,
   coalesce(t.merchant_name_override,t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') merchant,
   coalesce(t.merchant_name_clean,t.merchant_name_raw) original_merchant,
   t.description_raw description,t.merchant_name_override as override,t.note,
   t.category_id,c.name category,t.category_source,t.cashflow_type flow,t.cashflow_source,
   t.transfer_group_id,t.transfer_conflict,t.updated_at,
   t.transfer_conflict or t.cashflow_source in ('unclassified','possible_transfer','account_candidate','wallet_review','wallet_bank_review','zelle_review','zelle_conflict','payment_reversal')
     or (t.cashflow_type='expense' and c.category_key='uncategorized')
     or exists(select 1 from public.transfer_candidates r
        where not r.rejected and (r.outgoing_id=t.id or r.incoming_id=t.id)) as review,t.excluded_from_budget,t.payment_channel
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 left join public.categories c on c.id=t.category_id
 where a.is_active and not a.is_hidden and t.removed_at is null and t.superseded_by is null;

-- Optional operator-only historical pass. Never invoke it during deployment.
create function private.backfill_payment_channels(p_user uuid,p_provider text,p_after uuid default null)
returns table(next_id uuid,processed integer) language plpgsql set search_path='' as $$
declare ids uuid[];
begin
  if not private.can_edit_finance(p_user,p_provider) then return; end if;
  select array(select t.id from public.transactions t
    join public.accounts a on a.id=t.account_id and a.user_id=t.user_id and a.provider=t.provider
    join public.institutions b on b.id=a.institution_id and b.user_id=t.user_id and b.provider=t.provider
    where t.user_id=p_user and t.provider=p_provider and t.removed_at is null and t.superseded_by is null
      and (p_after is null or t.id>p_after) and t.payment_channel is null
      and private.payment_channel(b.provider_institution_id,t.description_raw,t.amount_minor) is not null
    order by t.id limit 250) into ids;
  perform private.refresh_ledger(p_user,p_provider,ids);
  return query select ids[cardinality(ids)],cardinality(ids);
end;
$$;
revoke all on function private.backfill_payment_channels(uuid,text,uuid) from public,anon,authenticated,service_role;
