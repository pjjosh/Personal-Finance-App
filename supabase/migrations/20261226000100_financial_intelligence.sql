-- The ingestion worker and owner actions serialize on the owner's profile.
-- The mobile role retains SELECT only, with auth.uid() filtering every read.
create table public.category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('plaid_sandbox','plaid')),
  rule_type text not null check (rule_type in ('merchant_exact','merchant_contains','description_contains','account')),
  match_value text,
  account_id uuid,
  category_id uuid not null,
  priority integer not null check (priority between 0 and 9999),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,provider,id),
  foreign key(user_id,account_id) references public.accounts(user_id,id),
  foreign key(user_id,category_id) references public.categories(user_id,id),
  check (case when rule_type='account' then account_id is not null and match_value is null
    else account_id is null and match_value is not null and length(trim(match_value)) between 1 and 160 end)
);
create trigger category_rules_updated before update on public.category_rules
for each row execute function private.set_updated_at();

alter table public.transactions
  add constraint transaction_scope unique(user_id,provider,id),
  add column category_rule_id uuid,
  add column superseded_by uuid,
  add column transfer_conflict boolean not null default false,
  add foreign key(user_id,provider,category_rule_id) references public.category_rules(user_id,provider,id)
    on delete set null (category_rule_id),
  add foreign key(user_id,provider,superseded_by) references public.transactions(user_id,provider,id),
  add check (superseded_by is null or superseded_by <> id);

create index transaction_pending_reference on public.transactions(user_id,provider,pending_transaction_provider_id)
  where pending_transaction_provider_id is not null;
create index transaction_magnitude on public.transactions(user_id,provider,abs(amount_minor::numeric),transaction_date);
create index transaction_group on public.transactions(user_id,provider,transfer_group_id)
  where transfer_group_id is not null;

-- Rejected pairs persist across replays. Only posted entries are eligible.
create table public.transfer_candidates (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  outgoing_id uuid not null,
  incoming_id uuid not null,
  rejected boolean not null default false,
  primary key(outgoing_id,incoming_id),
  check (outgoing_id<>incoming_id),
  foreign key(user_id,provider,outgoing_id) references public.transactions(user_id,provider,id) on delete cascade,
  foreign key(user_id,provider,incoming_id) references public.transactions(user_id,provider,id) on delete cascade
);
create index transfer_candidates_incoming on public.transfer_candidates(incoming_id);

revoke all on public.category_rules, public.transfer_candidates from public,anon,authenticated,service_role;
grant select on public.category_rules, public.transfer_candidates to authenticated;
alter table public.category_rules enable row level security;
alter table public.transfer_candidates enable row level security;
create policy "Read own rules" on public.category_rules for select to authenticated
  using ((select auth.uid())=user_id);
create policy "Read own suggestions" on public.transfer_candidates for select to authenticated
  using ((select auth.uid())=user_id and not rejected);

create function private.normal_text(v text) returns text language sql immutable set search_path='' as $$
  select lower(trim(regexp_replace(coalesce(v,''),'[[:space:]]+',' ','g')))
$$;

-- Adapter for both stored and newly ingested provider fields. No provider taxonomy
-- is interpreted on the phone. A credit alone never establishes income or a return.
create function private.plaid_signals(t public.transactions, account_type text)
returns table(category_key text, flow text, evidence text)
language plpgsql immutable set search_path='' as $$
declare
  family text := coalesce(t.provider_category_primary,'');
  detail text := coalesce(t.provider_category_detailed,'');
  memo text := private.normal_text(coalesce(t.description_raw,'') || ' ' || coalesce(t.merchant_name_raw,''));
  credit boolean := t.amount_minor>0;
  reversal boolean := memo ~ '\m(returned payment|payment returned|payment reversal|reversed payment|chargeback|cash ?back|rewards?)\M'
    or detail ~ '(CASH_BACK|REWARD|PAYMENT_REVERSAL)';
  card boolean := (account_type='credit' and credit or account_type='depository' and t.amount_minor<0)
    and (detail in ('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT','LOAN_PAYMENTS_CREDIT_CARD')
      or memo ~ '\m(credit card (payment|autopay)|payment to (chase )?card|chase (credit )?crd (epay|autopay)|chase credit card (epay|autopay))\M'
      or (account_type='credit' and memo ~ '\m(payment thank you|payment received|automatic payment|autopay payment|online payment|payment - thank you)\M'));
begin
  category_key := case
    when detail like '%GROCERIES' then 'groceries'
    when detail like '%RENT' or detail like '%MORTGAGE_PAYMENT' then 'housing'
    when family='RENT_AND_UTILITIES' then 'utilities'
    when family='FOOD_AND_DRINK' then 'dining'
    when family='TRANSPORTATION' then 'transportation'
    when family='GENERAL_MERCHANDISE' then 'shopping'
    when family='MEDICAL' then 'health'
    when family='ENTERTAINMENT' then 'entertainment'
    when family='TRAVEL' then 'travel'
    when family='INCOME' and credit and account_type<>'credit' then 'income'
  end;
  flow := 'adjustment';
  evidence := 'unclassified';
  if reversal or t.amount_minor=0 then
    evidence := 'other';
    category_key := null;
  elsif credit and family<>'INCOME' and memo !~ '\m(tax|irs|treasury)\M' and (memo ~ '\m(refund|purchase return|returned purchase|merchandise credit)\M' or detail like '%REFUND') then
    flow := 'expense';
    evidence := 'refund';
  elsif card then
    category_key := null;
    flow := 'transfer';
    evidence := 'card_payment';
  elsif account_type='investment' and memo ~ '\m(buy|sell|bought|sold|reinvest|dividend)\M' then
    flow := 'investment';
    evidence := 'investment';
    category_key := null;
  elsif detail in ('TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS','TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS')
      or memo ~ '\m(internal transfer|transfer (to|from) (checking|savings|brokerage))\M' then
    flow := 'transfer';
    evidence := 'account_transfer';
    category_key := null;
  elsif detail in ('TRANSFER_IN_ACCOUNT_TRANSFER','TRANSFER_OUT_ACCOUNT_TRANSFER') then
    evidence := 'account_candidate';
    category_key := null;
  elsif family in ('TRANSFER_IN','TRANSFER_OUT') or memo ~ '\m(transfer|xfer)\M' then
    evidence := 'possible_transfer';
    category_key := null;
  elsif family='INCOME' and credit and account_type<>'credit' then
    flow := 'income';
    evidence := 'provider';
  elsif t.amount_minor<0 and account_type<>'investment'
    and (category_key is not null or family in ('BANK_FEES','PERSONAL_CARE','HOME_IMPROVEMENT',
    'GENERAL_SERVICES','GOVERNMENT_AND_NON_PROFIT') or memo ~ '\m(interest charge|annual fee|late fee)\M') then
    flow := 'expense';
    evidence := 'provider';
  end if;
  return next;
end;
$$;

create function private.classify_transactions(p_user uuid,p_provider text,p_ids uuid[],categories_only boolean default false)
returns void language sql set search_path='' as $$
  with resolved as (
    select t.id, r.id rule_id, coalesce(r.category_id,c.id,fallback.id) category_id,
      case when r.id is not null then 'rule' when c.id is not null then 'provider' else 'fallback' end category_source,
      s.flow, s.evidence
    from public.transactions t
    join public.accounts a on a.id=t.account_id
    cross join lateral private.plaid_signals(t,a.type) s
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
-- Only the first explicit replacement inherits edits. Keeping the link on
-- the original row prevents a replay from resurrecting cleared overrides.
create function private.reconcile_pending(p_user uuid,p_provider text,p_ids uuid[])
returns uuid[] language plpgsql set search_path='' as $$
declare
  matched uuid[];
begin
  with pairs as materialized (
    select p.id pending_id, f.id posted_id
    from public.transactions p join public.transactions f
      on f.user_id=p.user_id and f.provider=p.provider and f.account_id=p.account_id
      and f.pending_transaction_provider_id=p.provider_transaction_id and f.id<>p.id
    where p.user_id=p_user and p.provider=p_provider and p.pending and not f.pending
      and p.superseded_by is null and f.removed_at is null and f.superseded_by is null
      and (p.id=any(p_ids) or f.id=any(p_ids))
      and not exists (
        select 1 from public.transactions b where b.user_id=p.user_id and b.provider=p.provider
          and b.account_id=p.account_id and not b.pending and b.id<>f.id
          and b.pending_transaction_provider_id=p.provider_transaction_id and b.removed_at is null
      )
  ), inherited as (
    update public.transactions f set
      merchant_name_override=coalesce(f.merchant_name_override,p.merchant_name_override),
      note=coalesce(f.note,p.note),
      excluded_from_budget=f.excluded_from_budget or p.excluded_from_budget,
      category_id=case when f.category_source is distinct from 'manual' and p.category_source='manual'
        then p.category_id else f.category_id end,
      category_source=case when p.category_source='manual' then 'manual' else f.category_source end,
      cashflow_type=case when f.cashflow_source is distinct from 'manual' and p.cashflow_source='manual'
        then p.cashflow_type else f.cashflow_type end,
      transfer_group_id=case when f.cashflow_source is distinct from 'manual' and p.cashflow_source='manual'
        then p.transfer_group_id else f.transfer_group_id end,
      cashflow_source=case when p.cashflow_source='manual' then 'manual' else f.cashflow_source end
    from pairs x join public.transactions p on p.id=x.pending_id
    where f.id=x.posted_id returning f.id
  ), retired as (
    update public.transactions p set superseded_by=x.posted_id,removed_at=coalesce(p.removed_at,now())
    from pairs x where p.id=x.pending_id returning p.id
  )
  select array_agg(id) into matched from inherited;

  -- Multiple postings can reference the same authorization. Retire it
  -- without guessing which split should inherit the original user edits.
  update public.transactions p set removed_at=now() where p.user_id=p_user and p.provider=p_provider
    and p.removed_at is null and ((p.id=any(p_ids) and p.superseded_by is not null)
      or (p.pending and exists(select 1 from public.transactions f where f.user_id=p_user
        and f.provider=p_provider and f.account_id=p.account_id and not f.pending
        and f.pending_transaction_provider_id=p.provider_transaction_id and f.removed_at is null
        and (p.id=any(p_ids) or f.id=any(p_ids)))));
  return p_ids || coalesce(matched,'{}'::uuid[]);
end;
$$;

-- Recompute both sides, including old amounts on corrections. Equal amounts
-- alone can prompt review but never authorize an automatic transfer.
create function private.match_transfers(p_user uuid,p_provider text,p_ids uuid[])
returns void language plpgsql set search_path='' as $$
begin
  delete from public.transfer_candidates where user_id=p_user and provider=p_provider
    and not rejected and (outgoing_id=any(p_ids) or incoming_id=any(p_ids));

  with eligible as materialized (
    select t.id,t.account_id,t.amount_minor,t.currency_code,t.transaction_date,t.cashflow_source,
      a.type account_type
    from public.transactions t join public.accounts a on a.id=t.account_id
    where t.user_id=p_user and t.provider=p_provider and t.id=any(p_ids)
      and not t.pending and t.removed_at is null and t.superseded_by is null
      and t.cashflow_source in ('account_transfer','card_payment','account_candidate','possible_transfer','unclassified')
  ), candidates as (
    select o.id outgoing,i.id incoming,
      count(*) over(partition by o.id) outgoing_count,
      count(*) over(partition by i.id) incoming_count,
      case
        when o.account_type='depository' and i.account_type='credit'
          and 'card_payment' in (i.cashflow_source,o.cashflow_source) then 'card_payment'
        when o.account_type in ('depository','investment') and i.account_type in ('depository','investment')
          and o.cashflow_source in ('account_transfer','account_candidate','possible_transfer')
          and i.cashflow_source in ('account_transfer','account_candidate','possible_transfer')
          and ('account_transfer' in (o.cashflow_source,i.cashflow_source)
            or (o.cashflow_source='account_candidate' and i.cashflow_source='account_candidate'))
          then 'matched_transfer'
      end reason
    from eligible o join eligible i on o.account_id<>i.account_id and o.amount_minor<0
      and i.amount_minor>0 and o.amount_minor::numeric = -i.amount_minor::numeric
      and o.currency_code=i.currency_code and i.transaction_date between o.transaction_date-3 and o.transaction_date+3
    where not exists (select 1 from public.transfer_candidates r
      where r.outgoing_id=o.id and r.incoming_id=i.id and r.rejected)
  ), pairs as (
    select *,reason is not null and outgoing_count=1 and incoming_count=1 as certain from candidates
  ), suggestions as (
    insert into public.transfer_candidates(user_id,provider,outgoing_id,incoming_id)
      select p_user,p_provider,outgoing,incoming from pairs where not certain
  )
  update public.transactions t set cashflow_type='transfer',cashflow_source=p.reason,
    transfer_group_id=p.outgoing
    from pairs p where p.certain and t.id in (p.outgoing,p.incoming);

  -- A manual pair survives a provider correction, but the owner should see
  -- when its other leg disappeared or no longer balances.
  with checked as (
    select t.id,not exists (
      select 1 from public.transactions b where b.user_id=t.user_id and b.provider=t.provider
        and b.transfer_group_id=t.transfer_group_id and b.account_id<>t.account_id
        and b.removed_at is null and b.superseded_by is null and b.currency_code=t.currency_code
        and b.amount_minor::numeric = -t.amount_minor::numeric
    ) conflict
    from public.transactions t where t.user_id=p_user and t.provider=p_provider
      and t.cashflow_source='manual' and t.transfer_group_id is not null
  )
  update public.transactions t set transfer_conflict=c.conflict from checked c
    where t.id=c.id and t.transfer_conflict<>c.conflict;
end;
$$;

create function private.refresh_ledger(p_user uuid,p_provider text,p_ids uuid[],previous_amounts numeric[] default '{}')
returns void language plpgsql set search_path='' as $$
declare
  affected uuid[];
  magnitudes numeric[];
begin
  if coalesce(cardinality(p_ids),0)=0 then return; end if;
  affected := private.reconcile_pending(p_user,p_provider,p_ids);
  select array_agg(distinct abs(amount_minor::numeric)) into magnitudes from public.transactions
    where user_id=p_user and provider=p_provider and id=any(affected);
  select array_agg(id) into affected from public.transactions
    where user_id=p_user and provider=p_provider and abs(amount_minor::numeric)=any(magnitudes || previous_amounts);
  perform private.classify_transactions(p_user,p_provider,affected);
  perform private.match_transfers(p_user,p_provider,affected);
end;
$$;

-- Preserve the existing ordered provider writes, assertions, run statistics
-- and cursor checks. The inner commit is only visible after the wrapper succeeds.
alter function public.complete_transaction_sync(uuid,text,text,integer,jsonb,text) set schema private;
revoke all on function private.complete_transaction_sync(uuid,text,text,integer,jsonb,text)
  from public,anon,authenticated,service_role;

create function public.complete_transaction_sync(
  p_run_id uuid, p_start_cursor text, p_next_cursor text, p_pages integer,
  p_changes jsonb, p_registered_webhook text
) returns void language plpgsql security definer set search_path='' as $$
declare
  item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
  keys text[];
  old_amounts numeric[];
  changed uuid[];
begin
  perform 1 from public.profiles where user_id=item.user_id for update;
  select array_agg(distinct c->>'provider_transaction_id') into keys from jsonb_array_elements(p_changes) c;
  select array_agg(distinct abs(amount_minor::numeric)) into old_amounts from public.transactions
    where user_id=item.user_id and provider=item.provider and provider_transaction_id=any(keys);
  perform private.complete_transaction_sync(p_run_id,p_start_cursor,p_next_cursor,p_pages,p_changes,p_registered_webhook);
  select array_agg(id) into changed from public.transactions
    where user_id=item.user_id and provider=item.provider and provider_transaction_id=any(keys);
  perform private.refresh_ledger(item.user_id,item.provider,changed,old_amounts);
end;
$$;
revoke all on function public.complete_transaction_sync(uuid,text,text,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.complete_transaction_sync(uuid,text,text,integer,jsonb,text) to service_role;

-- Admin-only, resumable keyset batches, including historical tombstones.
create function private.backfill_ledger(p_user uuid,p_provider text,p_after uuid default null)
returns table(next_id uuid, processed integer, classified integer, transfers integer, superseded integer)
language plpgsql set search_path='' as $$
declare
  batch uuid[];
begin
  perform 1 from public.profiles where user_id=p_user for update;
  select array(select id from public.transactions where user_id=p_user and provider=p_provider
    and (p_after is null or id>p_after) order by id limit 250) into batch;
  perform private.refresh_ledger(p_user,p_provider,batch);
  return query select batch[cardinality(batch)],cardinality(batch),
    count(*) filter(where removed_at is null and cashflow_type<>'adjustment')::integer,
    count(*) filter(where removed_at is null and is_transfer)::integer,
    count(*) filter(where superseded_by is not null)::integer
  from public.transactions where id=any(batch);
end;
$$;

revoke all on function private.normal_text(text), private.plaid_signals(public.transactions,text),
 private.classify_transactions(uuid,text,uuid[],boolean),private.reconcile_pending(uuid,text,uuid[]),
 private.match_transfers(uuid,text,uuid[]),private.refresh_ledger(uuid,text,uuid[],numeric[]),
 private.backfill_ledger(uuid,text,uuid) from public,anon,authenticated,service_role;
