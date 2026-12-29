-- NULL search ranks a bounded recent set. Any text, including '', searches
-- all eligible history. No write, score cache, provider request or schedule.
create index reimbursement_search on public.transactions(user_id,provider,currency_code,transaction_date desc,id desc)
  where amount_minor<0 and cashflow_type='expense' and not pending and removed_at is null and superseded_by is null;
create function public.get_reimbursement_options(p_provider text,p_receipt uuid,p_search text default null,
  p_page integer default 0,p_days integer default 30)
returns jsonb language sql stable security invoker set search_path='' as $$
  with receipt as materialized (
    select r.*,r.amount_minor-coalesce((select sum(amount_minor) from public.reimbursement_allocations
      where receipt_id=r.id and status='confirmed'),0) remaining
    from public.reimbursable_receipts r
    where r.user_id=(select auth.uid()) and r.provider=p_provider and r.id=p_receipt
      and p_days between 1 and 90 and p_page>=0 and coalesce(length(p_search),0)<=160
  ), eligible as (
    select e.*,r.remaining,r.transaction_date-e.transaction_date age,r.label,c.name category,
      e.category_id=r.preferred_category and c.category_key<>'uncategorized' as same_category,
      e.cost-coalesce((select sum(x.amount_minor) from public.reimbursement_allocations x
        where x.expense_id=e.id and x.receipt_id<>r.id and x.status='confirmed'),0) capacity
    from receipt r join public.reimbursable_expenses e
      using(user_id,provider,currency_code)
    left join public.categories c on c.id=e.category_id
    where case when p_search is not null then strpos(lower(e.merchant),lower(trim(p_search)))>0
      else r.remaining>0 and e.transaction_date between r.transaction_date-p_days and r.transaction_date
        and not exists(select from public.reimbursement_rejections j where j.expense_id=e.id and j.receipt_id=r.id)
        and not exists(select from public.reimbursement_allocations a where a.expense_id=e.id
          and a.receipt_id=r.id and a.status<>'revoked') end
  ), windowed as materialized (
    select * from eligible where capacity>0
    order by transaction_date desc,id desc
    limit case when p_search is null then 250 else 26 end
    offset case when p_search is null then 0 else greatest(0,p_page::bigint)*25 end
  ), evidence as (
    select w.*,
      case when remaining=capacity then 50 when cost in (remaining*2,remaining*3,remaining*4)
        and remaining<=capacity then 20 else 10 end amount_points,
      case when p_search is null then exists(
        select from regexp_split_to_table(lower(left(label,256)),'[^[:alnum:]]+') word
        where length(word)>=4 and word ~ '[[:alpha:]]'
          and word not in ('zelle','venmo','payment','payments','from','transfer','transaction','debit','credit','purchase','online')
          and word=any(regexp_split_to_array(lower(left(merchant,256)),'[^[:alnum:]]+'))
      ) else false end common_word
    from windowed w
  ), ranked as (
    select e.*,case when p_search is null then amount_points+greatest(0,30-age)+
      case when common_word then 15 else 0 end + case when same_category then 5 else 0 end else 0 end score
    from evidence e
  ), candidates as (
    select *,count(*) over(partition by score)>1 as tied
    from ranked where p_search is not null or score>=30
    order by score desc,transaction_date desc,id desc limit case when p_search is null then 5 else 26 end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'version',updated_at,'date',transaction_date,'merchant',merchant,'category',category,
    'amount',cost::text,'capacity',capacity::text,'score',score,'scoringVersion',1,
    'ambiguous',p_search is null and tied,
    'reasons',case when p_search is null then array_remove(array[
      case amount_points when 50 then 'Exact remaining amount' when 20 then 'Possible equal share' else 'Partial amount' end,
      case when age=0 then 'Same day' when age=1 then '1 day earlier' else age||' days earlier' end,
      case when common_word then 'Similar wording' end,case when same_category then 'Same category' end],null) else '{}'::text[] end)
    order by score desc,transaction_date desc,id desc),'[]') from candidates
$$;
revoke all on function public.get_reimbursement_options(text,uuid,text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.get_reimbursement_options(text,uuid,text,integer,integer) to authenticated;
