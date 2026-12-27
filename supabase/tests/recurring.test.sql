begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions;
select no_plan();
select gen_random_uuid() as owner,gen_random_uuid() as stranger \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
select create_plaid_link_attempt(:'owner',now()+interval '1 hour') as attempt \gset
select claim_plaid_link_attempt(:'owner',:'attempt',true);
select save_plaid_link_item(:'owner',:'attempt','recurring-item','sealed');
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
  perform queue_plaid_webhook('recurring-item');
  perform private.dispatch_transaction_sync('http://localhost/unused');
  select dispatch_token into strict token from private.sync_runs r join private.plaid_items i on i.id=r.item_id
    where i.plaid_item_id='recurring-item' and r.status='queued';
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


select set_config('request.jwt.claim.sub',:'owner',true);
select (now() at time zone timezone)::date as today from profiles where user_id=:'owner' \gset
select is(recurring_date('2028-01-31','monthly',1),'2028-02-29'::date,'Leap year');
select is(recurring_date('2028-01-31','monthly',2),'2028-03-31'::date,'Month end retained');
select is(recurring_date('2026-12-15','semimonthly',1),'2026-12-31'::date,'Second payroll slot');
select is(recurring_date('2026-12-31','semimonthly',1),'2027-01-15'::date,'First payroll slot');
select is(recurring_date('2026-12-31','quarterly',1),'2027-03-31'::date,'Quarter boundary');

select pg_temp.sync(jsonb_agg(pg_temp.tx('sub'||i,'card',-1500,'Example video','ENTERTAINMENT')
    ||jsonb_build_object('transaction_date',:'today'::date-7*i+1))) from generate_series(1,3) i;
create temp view streams as select * from recurring_streams where user_id=:'owner' and provider='plaid_sandbox';
select id as sub,updated_at as version from streams where detected_name='Example video' \gset
select is((select detected_frequency from streams where id=:'sub'),'weekly','Automatic detection from sync');
select is((select next_expected_date from streams where id=:'sub'),:'today'::date+1,'Next charge');
select is(get_recurring_overview('plaid_sandbox')->'items','[]'::jsonb,'Candidate is not a forecast');
select is(get_recurring_overview('plaid')->>'candidates','0','Sandbox isolated');
select ok(not edit_recurring(:'stranger','plaid_sandbox',:'sub',:'version','confirm','{}'),'Cross-owner rejected');
select ok(not edit_recurring(:'owner','plaid',:'sub',:'version','confirm','{}'),'Cross-environment rejected');
select ok(edit_recurring(:'owner','plaid_sandbox',:'sub',:'version','confirm','{}'),'Confirm suggestion');
select ok(not edit_recurring(:'owner','plaid_sandbox',:'sub',:'version','dismiss','{}'),'Stale version rejected');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('pending','card',-1500,'Example video','ENTERTAINMENT')
  ||jsonb_build_object('transaction_date',:'today','pending',true)));
set local role authenticated;
select is(get_recurring_overview('plaid_sandbox')#>>'{items,0,pending}','true','Pending marked once');
select is(get_recurring_overview('plaid_sandbox')#>>'{items,0,amount}','-1500','Signed minor units as text');
select is(jsonb_array_length(get_recurring_overview('plaid_sandbox')->'items'),5,'Weekly occurrences over 30 days');
select is((select count(*) from recurring_occurrences),3::bigint,'Pending excluded from evidence');
reset role;
select pg_temp.sync(jsonb_build_array(pg_temp.tx('posted','card',-1500,'Example video','ENTERTAINMENT')
  ||jsonb_build_object('transaction_date',:'today'::date+1,'pending_transaction_provider_id','pending')));
select is((select occurrence_count from streams where id=:'sub'),4,'Posted contributes once');
select is(get_recurring_overview('plaid_sandbox')#>>'{items,0,due}',(:'today'::date+8)::text,'Prediction advanced');

create function pg_temp.save(k uuid,a text,d jsonb default '{}') returns boolean language sql as $$
 select edit_recurring(user_id,provider,id,updated_at,a,d) from streams where id=k
$$;
select id as posted from ledger where provider_transaction_id='posted' \gset
select ok(pg_temp.save(:'sub','exclude_transaction',jsonb_build_object('transaction',:'posted')),'Exclude one match');
select private.backfill_recurring(:'owner','plaid_sandbox');
select is((select occurrence_count from streams where id=:'sub'),3,'Exclusion persists');
select ok(pg_temp.save(:'sub','restore_transaction',jsonb_build_object('transaction',:'posted')),'Undo exclusion');
select ok(pg_temp.save(:'sub','edit','{"name":"TV","frequency":"biweekly"}'),'Rename and change frequency');
select ok(pg_temp.save(:'sub','dismiss'),'Dismiss');
select private.backfill_recurring(:'owner','plaid_sandbox');
select is((select status from streams where id=:'sub'),'dismissed','Replay preserves dismissal');
select is((select name_override from streams where id=:'sub'),'TV','Replay preserves rename');
select is((select frequency_override from streams where id=:'sub'),'biweekly','Replay preserves frequency');
select ok(pg_temp.save(:'sub','restore'),'Restore dismissed stream');
select ok(pg_temp.save(:'sub','confirm'),'Confirm again');
update accounts set is_hidden=true where user_id=:'owner' and type='credit';
select is(get_recurring_overview('plaid_sandbox')->'items','[]'::jsonb,'Hidden suppressed');
update accounts set is_hidden=false where user_id=:'owner' and type='credit';
select is((select count(*) from connected_recurring where id=:'sub'),1::bigint,'Visible again');

select pg_temp.sync(jsonb_agg(pg_temp.tx(label||i,account,amount,label,family)
  ||jsonb_build_object('transaction_date',recurring_date('2026-01-15',frequency,i))))
from generate_series(0,4) i cross join lateral (values
 ('Employer','bank',100000+i*100,'INCOME','biweekly'),
 ('Power','bank',-9000-i*300,'RENT_AND_UTILITIES','monthly'),
 ('Payroll','bank',12000,'INCOME','semimonthly'),
 ('Quarter','bank',-12000,'ENTERTAINMENT','quarterly'),
 ('Annual','bank',-10000,'ENTERTAINMENT','annual'),
 ('Refund','card',300,'ENTERTAINMENT','monthly'),
 ('Internal transfer','bank',-50000,'TRANSFER_OUT','monthly'),
 ('Transfer from checking','save',50000,'TRANSFER_IN','monthly'),
 ('BUY stock','invest',-5000,'','monthly'),
 ('Payment to Chase card','bank',-32000,'','monthly'),
 ('Payment Thank You','card',32000,'','monthly')
) x(label,account,amount,family,frequency);
select is((select detected_frequency from streams where detected_name='Employer'),'biweekly','Variable paycheck');
select is((select detected_frequency from streams where detected_name='Payroll'),'semimonthly','Calendar payroll');
select is((select expected_amount_minor from streams where detected_name='Power'),-9900::bigint,'Recent median');
select is((select detected_frequency from streams where detected_name='Quarter'),'quarterly','Quarterly');
select is((select detected_frequency from streams where detected_name='Annual'),'annual','Annual');
select is((select count(*) from streams where flow='transfer'),2::bigint,'One outgoing transfer and one card payment');
select ok(not exists(select from streams where detected_name in ('Refund','BUY stock','Payment Thank You','Transfer from checking')),
  'Refunds, investments and transfer credits excluded');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('one','bank',-9007199254740993,'One','ENTERTAINMENT')));
select get_budget_month('plaid_sandbox','2026-12-01')::text as budget,get_net_worth('plaid_sandbox')::text as worth \gset
select ok(edit_recurring(user_id,provider,id,updated_at,'create_from_transaction','{"frequency":"monthly"}'),'Manual stream')
 from ledger where provider_transaction_id='one';
select private.backfill_recurring(:'owner','plaid_sandbox');
select is((select amount from connected_recurring where name='One'),'-9007199254740993','Exact amount');
select is(get_budget_month('plaid_sandbox','2026-12-01')::text,:'budget','Historical budget unchanged');
select is(get_net_worth('plaid_sandbox')::text,:'worth','Net worth unchanged');
select ok(pg_temp.action('one','edit','{"flow":"transfer","merchant":"","note":""}'),'Manual reclassification');
select is((select occurrence_count from streams where detected_name='One'),0,'Reclassified payment no longer predicted');
select pg_temp.sync('[{"operation":"removed","provider_transaction_id":"posted","provider_account_id":"card"}]');
select is((select occurrence_count from streams where id=:'sub'),3,'Removal updates evidence');

-- Cross the fit window, including simultaneous charges from one merchant.
select pg_temp.sync(jsonb_agg(pg_temp.tx('bundle'||m||'-'||i,'card',m,'Bundle','ENTERTAINMENT')
  ||jsonb_build_object('transaction_date',recurring_date(start_day,'monthly',i))))
from generate_series(0,17) i cross join (values(-1200,'2024-01-31'::date),(-1400,'2024-01-15'::date)) prices(m,start_day);
select is((select count(*) from streams where detected_name='Bundle'),2::bigint,'Two subscriptions, same merchant');
select is((select min(occurrence_count) from streams where detected_name='Bundle'),18,'Older charges attach on first pass');
select jsonb_agg(to_jsonb(s) order by id)::text as first_run from streams s \gset
select private.backfill_recurring(:'owner','plaid_sandbox');
select is((select jsonb_agg(to_jsonb(s) order by id)::text from streams s),:'first_run','Backfill replay preserves ids and versions');

select pg_temp.sync(jsonb_agg(pg_temp.tx('second'||i,'bank',92000,'Calendar pay','INCOME')
   ||jsonb_build_object('transaction_date',recurring_date('2026-01-15','semimonthly',i))))
from generate_series(0,2) i;
select pg_temp.sync(jsonb_build_array(pg_temp.tx('second3','bank',92000,'Calendar pay','INCOME')
   ||jsonb_build_object('transaction_date','2026-02-28')));
select is((select detected_frequency from streams where detected_name='Calendar pay'),'semimonthly','Refine incremental payday pattern');
select is((select next_expected_date from streams where detected_name='Calendar pay'),'2026-03-15'::date,'Next calendar payday');

select pg_temp.sync(jsonb_agg(pg_temp.tx('irregular'||i,'card',-1200,'Grocer','FOOD_AND_DRINK')
  ||jsonb_build_object('transaction_date','2025-01-01'::date+i))) from unnest(array[0,2,9,35,36]) i;
select ok(not exists(select from streams where detected_name='Grocer'),'Irregular purchases ignored');
select pg_temp.sync(jsonb_agg(pg_temp.tx('currency'||i,'card',-1800,'Same name','ENTERTAINMENT')
  ||jsonb_build_object('transaction_date',recurring_date('2026-01-01','monthly',i),
  'currency_code',case when i=2 then 'CAD' else 'USD' end))) from generate_series(0,2) i;
select ok(not exists(select from streams where detected_name='Same name'),'No mixed currencies');
select ok(pg_temp.save(id,'confirm'),'Confirm older subscription') from streams where detected_name='Bundle' and expected_amount_minor=-1200;
select ok(not exists(select from jsonb_array_elements(get_recurring_overview('plaid_sandbox')->'items') f
  where f->>'name'='Bundle'),'No stale projection');
select pg_temp.sync(jsonb_agg(pg_temp.tx('price'||i,'card',case when i<3 then -1000 else -1100 end,
  'Streaming','ENTERTAINMENT')||jsonb_build_object('transaction_date',recurring_date('2025-01-31','monthly',i))))
from generate_series(0,5) i;
select is((select occurrence_count from streams where detected_name='Streaming'),6,'Price change keeps a single subscription');
select is((select expected_amount_minor from streams where detected_name='Streaming'),-1100::bigint,'New price is reflected');
select ok(not has_table_privilege('authenticated','public.recurring_streams','update')
 and not has_table_privilege('anon','public.recurring_stream_transactions','select')
 and not has_function_privilege('authenticated','public.edit_recurring(uuid,text,uuid,timestamptz,text,jsonb)','execute'),
 'Only service mutations and authenticated reads');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'stranger',true);
select ok(not exists(select from recurring_streams) and not exists(select from recurring_stream_transactions)
 and not exists(select from connected_recurring) and not exists(select from recurring_occurrences),'Owner RLS');
reset role;
select * from finish();
rollback;
