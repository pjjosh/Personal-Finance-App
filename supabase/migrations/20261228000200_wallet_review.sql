-- No historical rewrite. Only refresh_ledger and explicit rule edits invoke this path.
-- Keep provider evidence and category overrides. Neither an income category nor a
-- transfer-like memo establishes the purpose of a wallet payment.
create function private.ledger_signals(t public.transactions,account_type text,institution text)
returns table(category_key text, flow text, evidence text)
language plpgsql immutable set search_path='' as $$
begin
  if t.provider='plaid' and institution='ins_132083' then
    return query select null::text, 'adjustment'::text, 'wallet_review'::text;
  elsif t.provider='plaid' and institution='ins_56'
    and (coalesce(t.description_raw,'') || ' ' || coalesce(t.merchant_name_raw,'')) ~* '\mvenmo\M' then
    -- Keep supported spending on the bank ledger until the owner confirms a funding pair.
    return query select case when s.flow='expense' then s.category_key end,
      case when s.flow='expense' then 'expense' else 'adjustment' end, 'wallet_bank_review'::text
      from private.plaid_signals(t,account_type) s;
  else
    return query select * from private.plaid_signals(t,account_type);
  end if;
end;
$$;
revoke all on function private.ledger_signals(public.transactions,text,text) from public,anon,authenticated,service_role;

create or replace function private.classify_transactions(p_user uuid,p_provider text,p_ids uuid[],categories_only boolean default false)
returns void language sql set search_path='' as $$
  with scope as materialized (
    select exists(select from public.institutions where user_id=p_user and provider=p_provider
      and provider_institution_id='ins_132083') wallet_connected
  ), resolved as (
    select t.id, r.id rule_id, coalesce(r.category_id,c.id,fallback.id) category_id,
      case when r.id is not null then 'rule' when c.id is not null then 'provider' else 'fallback' end category_source,
      s.flow, s.evidence
    from public.transactions t
    join public.accounts a on a.id=t.account_id
    left join public.institutions b on b.id=a.institution_id and b.user_id=t.user_id and b.provider=t.provider
    cross join scope
    cross join lateral private.ledger_signals(t,a.type,
      case when scope.wallet_connected then b.provider_institution_id end) s
    join public.categories fallback on fallback.user_id=t.user_id and fallback.category_key='uncategorized'
    left join public.categories c on c.user_id=t.user_id and c.category_key=s.category_key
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
    category_id=case when t.category_source='manual' then t.category_id else x.category_id end,
    category_source=case when t.category_source='manual' then 'manual' else x.category_source end,
    category_rule_id=case when t.category_source='manual' then null else x.rule_id end,
    cashflow_type=case when categories_only or t.cashflow_source='manual' then t.cashflow_type else x.flow end,
    cashflow_source=case when categories_only or t.cashflow_source='manual' then t.cashflow_source else x.evidence end,
    transfer_group_id=case when categories_only or t.cashflow_source='manual' then t.transfer_group_id end
  from resolved x where t.id=x.id
$$;

-- Keep wallet rows outside the generic card and internal transfer heuristics.
-- Until the real data establishes stronger evidence, only suggest exact posted
-- pairs with an explicit bank-side signal. Never auto-confirm a wallet transfer.
alter function private.match_transfers(uuid,text,uuid[]) rename to match_non_wallet_transfers;
create function private.match_transfers(p_user uuid,p_provider text,p_ids uuid[])
returns void language plpgsql set search_path='' as $$
begin
  perform private.match_non_wallet_transfers(p_user,p_provider,p_ids);
  if p_provider<>'plaid' then return; end if;
  with legs as materialized (
    select id,account_id,amount_minor,currency_code,transaction_date,cashflow_source
    from public.transactions
    where user_id=p_user and provider=p_provider and id=any(p_ids)
      and not pending and removed_at is null and superseded_by is null
      and cashflow_source in ('wallet_review','wallet_bank_review')
      and transfer_group_id is null
  )
  insert into public.transfer_candidates(user_id,provider,outgoing_id,incoming_id)
    select p_user,p_provider,o.id,i.id from legs o join legs i
      on o.cashflow_source<>i.cashflow_source and o.account_id<>i.account_id
      and o.amount_minor<0 and o.amount_minor::numeric=-i.amount_minor::numeric
      and o.currency_code=i.currency_code
      and i.transaction_date between o.transaction_date-3 and o.transaction_date+3
    on conflict (outgoing_id,incoming_id) do nothing;
end;
$$;
revoke all on function private.match_transfers(uuid,text,uuid[]) from public,anon,authenticated,service_role;

create or replace view public.connected_ledger with (security_invoker=true) as
 select t.id,t.user_id,t.provider,t.account_id,coalesce(nullif(a.nickname,''),a.name) account,
   t.transaction_date as date,t.amount_minor::text amount,t.currency_code currency,t.pending,
   coalesce(t.merchant_name_override,t.merchant_name_clean,t.merchant_name_raw,t.description_raw,'Transaction') merchant,
   coalesce(t.merchant_name_clean,t.merchant_name_raw) original_merchant,
   t.description_raw description,t.merchant_name_override as override,t.note,
   t.category_id,c.name category,t.category_source,t.cashflow_type flow,t.cashflow_source,
   t.transfer_group_id,t.transfer_conflict,t.updated_at,
   t.transfer_conflict or t.cashflow_source in ('unclassified','possible_transfer','account_candidate','wallet_review','wallet_bank_review')
     or (t.cashflow_type='expense' and c.category_key='uncategorized')
     or exists(select 1 from public.transfer_candidates r
        where not r.rejected and (r.outgoing_id=t.id or r.incoming_id=t.id)) as review,t.excluded_from_budget
 from public.transactions t join public.accounts a on a.id=t.account_id and a.provider=t.provider
 left join public.categories c on c.id=t.category_id
 where a.is_active and not a.is_hidden and t.removed_at is null and t.superseded_by is null;
