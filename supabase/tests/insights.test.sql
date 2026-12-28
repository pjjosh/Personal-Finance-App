begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner,gen_random_uuid() as stranger,gen_random_uuid() as bank,
  gen_random_uuid() as stream, date_trunc('month',now() at time zone 'Pacific/Kiritimati')::date as start_day \gset
insert into auth.users(id) values (:'owner'),(:'stranger');
update profiles set timezone='Pacific/Kiritimati' where user_id=:'owner';
select set_config('request.jwt.claim.sub',:'owner',true);
insert into accounts(id,user_id,provider,provider_account_id,name,type)
  values (:'bank',:'owner','plaid_sandbox','bank','Checking','depository');

select ok(not has_function_privilege('anon','get_insights(text,integer)','execute')
  and not (select prosecdef from pg_proc where oid='get_insights(text,integer)'::regprocedure),
  'Authenticated caller permissions only');
select is(get_insights('plaid_sandbox',2147483647),null,'Reject unsupported ranges');
select is(get_insights('unknown'),null,'Reject unsupported providers');
select is(jsonb_array_length(get_insights('plaid_sandbox')->'months'),6,'Six months by default');
select is(get_insights('plaid_sandbox',12)#>>'{months,0,month}',(:'start_day'::date-interval '11 months')::date::text,
  'Year boundary');
select is(get_insights('plaid_sandbox')->>'today',(now() at time zone 'Pacific/Kiritimati')::date::text,
  'Profile timezone');

insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
  cashflow_type,amount_minor,currency_code,pending,excluded_from_budget,category_id)
select :'owner',:'bank','plaid_sandbox',k,:'start_day'::date-make_interval(months=>n),
  flow,amount,case when k='foreign' then 'CAD' else 'USD' end,
  k in ('pending','hold'),k='skipped',c.id
from (values
 ('old',5,'expense',-9007199254740993),('hold',4,'expense',-100),
 ('cancel',3,'expense',-500),('refund',3,'expense',500),
 ('bill1',2,'expense',-1200),('dining',2,'expense',-500),
 ('bill2',1,'expense',-1500),('salary',1,'income',10000),('credit',1,'expense',200),
 ('card payment',1,'transfer',-8000),('transfer',1,'transfer',8000),('security',1,'investment',-6500),
 ('foreign',1,'expense',-9000),('skipped',1,'expense',-4000),('pending',1,'expense',-800),
 ('bill3',0,'expense',-1000)
) x(k,n,flow,amount)
left join categories c on c.user_id=:'owner' and c.category_key='dining' and k='dining';
update transactions set superseded_by=(select id from transactions where account_id=:'bank' and provider_transaction_id='bill3')
  where account_id=:'bank' and provider_transaction_id='pending';

insert into recurring_streams(id,user_id,provider,account_id,currency_code,flow,match_key,detected_name,
  status,detected_frequency,anchor_date,expected_amount_minor)
  values(:'stream',:'owner','plaid_sandbox',:'bank','USD','expense','power','Power',
    'confirmed','monthly',:'start_day',-1200);
insert into recurring_stream_transactions(user_id,provider,transaction_id,stream_id,matched_date,matched_amount_minor)
  select user_id,provider,id,:'stream',transaction_date,amount_minor from transactions
    where account_id=:'bank' and provider_transaction_id like 'bill%';

set local role authenticated;
select is(get_insights('plaid_sandbox')#>>'{months,0,totals,posted}','9007199254740993','Exact text');
select is(get_insights('plaid_sandbox')#>'{months,1,totals}','null'::jsonb,'Pending only is a gap');
select is(get_insights('plaid_sandbox')#>>'{months,2,totals,posted}','0','Real net zero is observed');
select is(get_insights('plaid_sandbox',3)#>>'{months,0,totals,saved}','-1700','Negative savings');
select is(get_insights('plaid_sandbox',3)#>'{months,0,totals,rate}','null'::jsonb,'Zero income');
select is(get_insights('plaid_sandbox',3)#>'{months,1,totals}',
  '{"posted":"1300","income":"10000","saved":"8700","rate":"8700"}'::jsonb,
  'Transfers, investments, exclusions and other currencies stay out, refunds reduce spending');
select is(get_insights('plaid_sandbox',3)#>>'{months,2,totals,posted}','1000','Posting counted once');
select ok((select bool_and(m->'totals'->>field = get_budget_month('plaid_sandbox',(m->>'month')::date)->>field
  or (m->'totals'->field='null'::jsonb and get_budget_month('plaid_sandbox',(m->>'month')::date)->field='null'::jsonb))
  from jsonb_array_elements(get_insights('plaid_sandbox',3)->'months') m
  cross join unnest(array['posted','income','saved','rate']) field),'All trend metrics agree with Budget');
select is(get_insights('plaid_sandbox')#>>'{categories,0,previous}','500','Largest absolute change first');
select is(get_insights('plaid_sandbox')#>>'{categories,0,latest}','0','Disappearing category');
select is(get_insights('plaid_sandbox')#>>'{categories,1,latest}','1300','Untargeted uncategorized spending');
select is(get_insights('plaid_sandbox')#>>'{recurring,0,latest}','1000','Latest observed payment');
select is(get_insights('plaid_sandbox')#>>'{recurring,0,previous}','1500','Previous observed payment');
select is(get_insights('plaid')#>'{months,5,totals}','null'::jsonb,'Other environment');
select is(get_insights('plaid')->'recurring','[]'::jsonb,'Other environment has no schedules');
select set_config('request.jwt.claim.sub',:'stranger',true);
select ok(get_insights('plaid_sandbox')->'categories'='null'::jsonb and
  get_insights('plaid_sandbox')->'recurring'='[]'::jsonb and
  get_insights('plaid_sandbox')#>'{months,5,totals}'='null'::jsonb,'Other owner sees no data');
reset role;
select set_config('request.jwt.claim.sub',:'owner',true);
update recurring_stream_transactions set is_excluded=true where stream_id=:'stream' and matched_date=:'start_day';
select is(get_insights('plaid_sandbox')#>>'{recurring,0,previous}','1200','Skip excluded occurrence');
select is(get_insights('plaid_sandbox')#>>'{recurring,0,latest}','1500','Increase after exclusion');
update transactions set excluded_from_budget=true where account_id=:'bank' and provider_transaction_id='bill2';
select is(get_insights('plaid_sandbox')->'recurring','[]'::jsonb,'Insufficient eligible payments');
update recurring_stream_transactions set is_excluded=false where stream_id=:'stream';
update recurring_streams set status='dismissed' where id=:'stream';
select is(get_insights('plaid_sandbox')->'recurring','[]'::jsonb,'Dismissed stream');
update transactions set category_id=null where account_id=:'bank' and provider_transaction_id='dining';
select is(jsonb_array_length(get_insights('plaid_sandbox')->'categories'),1,'Recategorization refreshes comparisons');
update accounts set is_hidden=true where id=:'bank';
select is(get_insights('plaid_sandbox')->'categories','null'::jsonb,'Hidden history suppresses comparison');
select * from finish();
rollback;
