begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions;
select no_plan();
select gen_random_uuid() as owner,gen_random_uuid() as stranger \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
select create_plaid_link_attempt(:'owner',now()+interval '1 hour') as attempt \gset
select claim_plaid_link_attempt(:'owner',:'attempt',true);
select save_plaid_link_item(:'owner',:'attempt','budget-item','sealed');
select finish_plaid_account_discovery(:'owner',:'attempt','test','Example',
 '[{"provider_account_id":"bank","name":"Checking","type":"depository"},
   {"provider_account_id":"card","name":"Card","type":"credit"},
   {"provider_account_id":"save","name":"Savings","type":"depository"},
   {"provider_account_id":"invest","name":"Brokerage","type":"investment"}]');

create function pg_temp.sync(batch jsonb) returns void language plpgsql as $$
declare
  token uuid;
  job jsonb;
begin
  perform queue_plaid_webhook('budget-item');
  perform private.dispatch_transaction_sync('http://localhost/unused');
  select dispatch_token into strict token from private.sync_runs r join private.plaid_items i on i.id=r.item_id
    where i.plaid_item_id='budget-item' and r.status='queued';
  job := claim_transaction_sync(token);
  perform complete_transaction_sync((job->>'run_id')::uuid,job->>'cursor',gen_random_uuid()::text,1,batch,null);
end;
$$;
create function pg_temp.tx(k text,a text,m bigint,d text='',f text='',detail text='') returns jsonb language sql as $$
 select jsonb_build_object('operation','added','provider_transaction_id',k,'provider_account_id',a,
   'amount_minor',m::text,'currency_code','USD','pending',false,'transaction_date','2026-12-01',
   'merchant_name_raw',d,'description_raw',d,'provider_category_primary',f,'provider_category_detailed',detail)
$$;
create temp view ledger as select t.*,c.category_key from transactions t left join categories c on t.category_id=c.id
  where t.user_id=:'owner' and t.provider='plaid_sandbox';
create function pg_temp.action(k text,a text,d jsonb) returns boolean language sql as $$
 select edit_connected_transaction(user_id,provider,id,updated_at,a,d) from ledger where provider_transaction_id=k
$$;

select id as dining from categories where user_id=:'owner' and category_key='dining' \gset
select id as groceries from categories where user_id=:'owner' and category_key='groceries' \gset
select id as foreign_category from categories where user_id=:'stranger' and category_key='housing' \gset
select set_config('request.jwt.claim.sub',:'owner',true);
create temp view december as select * from monthly_summaries where user_id=:'owner'
  and provider='plaid_sandbox' and month='2026-12-01' and currency_code='USD';
create temp view report as select get_budget_month('plaid_sandbox','2026-12-01') as data;
select is((select data->>'rate' from report),null,'No rate for empty month');

select pg_temp.sync(jsonb_build_array(
 pg_temp.tx('pending','card',-620,'Cafe','FOOD_AND_DRINK')||'{"pending":true}',
 pg_temp.tx('pay','bank',-11000,'Payment to Chase card'),
 pg_temp.tx('received','card',11000,'Payment Thank You'),
 pg_temp.tx('refund','card',500,'Purchase refund','FOOD_AND_DRINK'),
 pg_temp.tx('buy','invest',-9800,'BUY VTI'),
 pg_temp.tx('salary','bank',10000,'Payroll','INCOME'),
 pg_temp.tx('later','bank',5000,'Payroll','INCOME')||'{"pending":true}',
 pg_temp.tx('unclear','bank',5300),
 pg_temp.tx('fee','card',-200,'Annual fee'),
 pg_temp.tx('out','bank',-4000,'Internal transfer'),
 pg_temp.tx('in','save',4000,'Transfer from checking'),
 pg_temp.tx('other','bank',-9007199254740993,'Other','FOOD_AND_DRINK')||'{"currency_code":"CAD"}',
 pg_temp.tx('meal','card',-3020,'Cafe','FOOD_AND_DRINK')
));
select results_eq('select income_minor,expense_minor,pending_expense_minor,saved_minor,savings_rate_bps from december',
  'values (10000::numeric,2720::numeric,620::numeric,7280::numeric,7280::numeric)',
  'Posted income, net expenses and savings ignore pending, card payments, transfers, investments and adjustments');
select is((select expense_minor from monthly_summaries where user_id=:'owner' and currency_code='CAD'),
  9007199254740993::numeric,'Foreign currency isolated without loss of precision');
select is((select data->>'committed' from report),'3340','Activity before budgeting includes unallocated categories');
select is((select data->>'target' from report),'0','No automatic target');
select is(get_budget_month('plaid','2026-12-01')->>'income','0','Environments isolated');
select is((select sum(-amount::numeric) from budget_entries where user_id=:'owner' and currency='USD'
  and budget_category_id=:'dining' and flow='expense'),3140::numeric,'Drill-down matches posted plus pending');
select jsonb_build_array(jsonb_build_object('target','3000','section','Flexible','category',:'dining')) as lines \gset
select ok(not edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',null,'save_budget',
  jsonb_set(:'lines','{0,category}',to_jsonb(:'foreign_category'::text))),'Reject another owner’s category');
select ok(not edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',null,'save_budget',:'lines'::jsonb||:'lines'::jsonb),
  'Reject duplicate targets');
select ok(edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',null,'save_budget',:'lines'),'Create December');
select (data->>'version')::timestamptz as version from report \gset
select is((select data->>'unallocated' from report),'7000','Unallocated uses targets');
select is((select data->'categories'->0->>'remaining' from report),'-140','Negative remaining includes pending');
select ok(not edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',null,'save_budget',:'lines'),'Reject stale create');
select ok(edit_budget(:'owner','plaid_sandbox','2027-01-01','USD',null,'copy_previous_month',null),'Explicit copy across year');
select is(get_budget_month('plaid_sandbox','2027-01-01')->>'target','3000','Copies targets only');
select ok(edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',:'version','save_budget',
  jsonb_set(:'lines','{0,target}','"0"')),'Update target');
select is((select data->>'progress' from report),null,'No division by zero');
select ok(not edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',:'version','delete_budget',null),'Reject stale delete');
select ok(edit_budget(:'owner','plaid_sandbox','2026-12-01','USD',(data->>'version')::timestamptz,
  'delete_budget',null),'Delete current plan') from report;
select is((select data->>'posted' from report),'2720','Delete keeps history');
select ok(pg_temp.action('meal','edit',jsonb_build_object('category',:'groceries','merchant','','flow','auto',
  'note','owner','excluded',true)),'Exclude through connected edit');
select is((select expense_minor from december),-300::numeric,'Refund can exceed remaining expenses');
select ok(not exists(select 1 from budget_entries where id=(select id from ledger where provider_transaction_id='meal')),
  'Excluded expense leaves drill-down');
select ok(pg_temp.action('meal','edit',jsonb_build_object('category',:'groceries','merchant','','flow','auto',
  'note','owner','excluded',false)),'Restore expense with manual category');
select is((select posted_spend_minor from monthly_category_summaries where category_id=:'groceries'),3020::numeric,
 'Manual recategorization moves expense');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('posted','card',-750,'Cafe','FOOD_AND_DRINK')||
 '{"pending_transaction_provider_id":"pending","transaction_date":"2027-01-01"}'));
select is((select pending_expense_minor from december),0::numeric,'Cross-month posting retires authorization');
select is(get_budget_month('plaid_sandbox','2027-01-01')->>'posted','750','Posting appears once in January');
select is(get_budget_month('plaid_sandbox','2027-01-01')->>'rate',null,'No savings rate without income');
select ok(edit_category_rule(:'owner','plaid_sandbox',null,null,'save_rule',
  jsonb_build_object('kind','merchant_exact','term','Cafe','priority',1,'active',true,'category',:'groceries')),
  'Historical rule edit');
select is((select posted_spend_minor from monthly_category_summaries where month='2027-01-01' and category_id=:'groceries'),
  750::numeric,'Rule updates historical totals');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('posted','card',-750,'Cafe','FOOD_AND_DRINK')||'{"operation":"modified"}'));
select is(get_budget_month('plaid_sandbox','2027-01-01')->>'posted','0','Date correction clears old month');
select is((select expense_minor from december),3470::numeric,'Corrected month refreshed');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('posted','card',-750)||'{"operation":"removed"}'));
select is((select expense_minor from december),2720::numeric,'Removal reverses contribution');
update accounts set is_hidden=true where user_id=:'owner' and type='credit';
select is((select expense_minor from december),0::numeric,'Visibility follows connected feed');
update accounts set is_hidden=false where user_id=:'owner' and type='credit';
select private.backfill_budget_months(:'owner','plaid_sandbox');
select private.backfill_budget_months(:'owner','plaid_sandbox');
select is((select expense_minor from december),2720::numeric,'Repeated backfill is stable');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('meal','card',-3020,'Cafe','FOOD_AND_DRINK')));
select is((select expense_minor from december),2720::numeric,'Replayed sync does not accumulate spending');
select ok(pg_temp.action('meal','edit','{"merchant":"","note":"","category":null,"flow":"transfer"}'),
  'Reclassify an expense as a transfer');
select is((select expense_minor from december),-300::numeric,'Transfer edit removes spending');
select ok(pg_temp.action('meal','edit','{"merchant":"","note":"","category":null,"flow":"auto"}'),
  'Restore automatic cashflow');
select is((select expense_minor from december),2720::numeric,'Restored expense counts once');

-- A summary failure must also undo the provider write and cursor advancement.
select transactions_cursor as before_cursor from private.plaid_items where plaid_item_id='budget-item' \gset
create function pg_temp.reject_summary() returns trigger language plpgsql as $$
begin
  raise exception 'Synthetic summary failure';
end;
$$;
create trigger reject_summary before insert on monthly_summaries for each row execute function pg_temp.reject_summary();
select throws_ok($$select pg_temp.sync(jsonb_build_array(pg_temp.tx('failed','card',-600,'Cafe','FOOD_AND_DRINK')))$$,
  'P0001','Synthetic summary failure','Summary failure aborts the sync');
drop trigger reject_summary on monthly_summaries;
select is((select transactions_cursor from private.plaid_items where plaid_item_id='budget-item'),:'before_cursor',
  'Failed summary leaves the cursor intact');
select ok(not exists(select from ledger where provider_transaction_id='failed')
  and (select expense_minor=2720 from december),'Ledger and summaries roll back together');
select ok(not has_table_privilege('authenticated','public.budget_lines','update')
  and not has_table_privilege('anon','public.monthly_summaries','select')
  and not has_function_privilege('authenticated','public.edit_budget(uuid,text,date,text,timestamptz,text,jsonb)','execute'),
  'No direct mutations or anonymous reads');
set local role authenticated;
select is(get_budget_month('plaid_sandbox','2026-12-01')->>'posted','2720','Owner RPC uses RLS');
select set_config('request.jwt.claim.sub',:'stranger',true);
select is(get_budget_month('plaid_sandbox','2026-12-01')->>'posted','0','No cross-owner totals');
select ok(not exists(select from budgets) and not exists(select from budget_lines)
  and not exists(select from monthly_summaries) and not exists(select from monthly_category_summaries)
  and not exists(select from budget_entries),'No cross-owner rows');
reset role;
select * from finish();
rollback;
