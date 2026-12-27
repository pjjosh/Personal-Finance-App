begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions;
select no_plan();
select gen_random_uuid() as owner,gen_random_uuid() as stranger \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
select create_plaid_link_attempt(:'owner',now()+interval '1 hour') as attempt \gset
select claim_plaid_link_attempt(:'owner',:'attempt',true);
select save_plaid_link_item(:'owner',:'attempt','ledger-item','sealed');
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
  perform queue_plaid_webhook('ledger-item');
  perform private.dispatch_transaction_sync('http://localhost/unused');
  select dispatch_token into strict token from private.sync_runs r join private.plaid_items i on i.id=r.item_id
    where i.plaid_item_id='ledger-item' and r.status='queued';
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

select pg_temp.sync(jsonb_build_array(
 pg_temp.tx('p','card',-100,'Coffee','FOOD_AND_DRINK')||'{"pending":true}',
 pg_temp.tx('pay','bank',-11000,'Payment to Chase card'),
 pg_temp.tx('received','card',11000,'Payment Thank You'),
 pg_temp.tx('refund','card',1500,'Purchase refund','FOOD_AND_DRINK','FOOD_AND_DRINK_GROCERIES'),
 pg_temp.tx('reward','card',11000,'Cash back rewards','INCOME'),
 pg_temp.tx('buy','invest',-9800,'BUY VTI'),
 pg_temp.tx('salary','bank',10000,'Payroll','INCOME'),
 pg_temp.tx('unknown','bank',5300),
 pg_temp.tx('fee','card',-200,'Annual fee'),
 pg_temp.tx('return','card',-11000,'Returned payment'),
 pg_temp.tx('cardonly','card',500,'Online payment'),
 pg_temp.tx('out','bank',-4000,'Internal transfer'),
 pg_temp.tx('in','save',4000,'Transfer from checking'),
 pg_temp.tx('market','bank',-3020,'  TEST   Market ','FOOD_AND_DRINK','FOOD_AND_DRINK_GROCERIES')
));
select is((select category_key from ledger where provider_transaction_id='market'),'groceries','Detailed mapping beats primary');
select results_eq($$select provider_transaction_id,cashflow_type from ledger order by 1$$,
 $$values ('buy','investment'),('cardonly','transfer'),('fee','expense'),('in','transfer'),
 ('market','expense'),('out','transfer'),('p','expense'),('pay','transfer'),('received','transfer'),
 ('refund','expense'),('return','adjustment'),('reward','adjustment'),('salary','income'),('unknown','adjustment')$$,
 'Purchases, refunds, transfers, salary, fees and unknown credits use independent flows');
select is((select count(distinct transfer_group_id) from ledger),2::bigint,'Two unambiguous pairs');
select is((select count(*) from ledger where transfer_group_id is not null),4::bigint,'One-sided payment stays unpaired');
select ok((select category_key='groceries' and amount_minor=1500 from ledger where provider_transaction_id='refund'),
  'Refund retains positive sign and purchase category');
select transfer_group_id as original_group from ledger where provider_transaction_id='pay' \gset
select pg_temp.sync(jsonb_build_array(pg_temp.tx('pay','bank',-11000,'Payment to Chase card')));
select is((select transfer_group_id from ledger where provider_transaction_id='received'),:'original_group'::uuid,
 'Replaying a payment preserves its group');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('received','card',11001,'Payment Thank You')));
select is((select count(*) from ledger where transfer_group_id=:'original_group'),0::bigint,'Correction invalidates both sides');

select id as groceries from categories where user_id=:'owner' and category_key='groceries' \gset
select id as dining from categories where user_id=:'owner' and category_key='dining' \gset
select id as housing from categories where user_id=:'owner' and category_key='housing' \gset
select jsonb_build_object('merchant','My cafe','category',:'housing','flow','transfer','note','Keep') as edits \gset
select ok(pg_temp.action('p','edit',:'edits'),'Owner can set manual fields');
update transactions set excluded_from_budget=true where provider_transaction_id='p' and user_id=:'owner';
select pg_temp.sync(jsonb_build_array(pg_temp.tx('p','card',-100)||'{"operation":"removed"}'));
select pg_temp.sync(jsonb_build_array(pg_temp.tx('post','card',-125,'Cafe','FOOD_AND_DRINK')||
  '{"pending_transaction_provider_id":"p"}'));
select ok((select category_key='housing' and category_source='manual' and note='Keep' and merchant_name_override='My cafe'
  and cashflow_source='manual' and is_transfer and excluded_from_budget and amount_minor=-125
  from ledger where provider_transaction_id='post'),'Removed pending edits survive changed posted amount');
select ok(pg_temp.action('post','edit','{"merchant":"","note":"","category":null,"flow":"auto"}'),'Reset automatic decisions');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('p','card',-100)||'{"pending":true}',
  pg_temp.tx('post','card',-125,'Cafe','FOOD_AND_DRINK')||'{"pending_transaction_provider_id":"p"}'));
select ok((select category_key='dining' and note is null and not is_transfer from ledger where provider_transaction_id='post'),
  'Replay cannot reapply a cleared edit');
select ok((select removed_at is not null and superseded_by is not null from ledger where provider_transaction_id='p'),
  'Replayed pending row stays retired');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('posted-first','bank',-1)||'{"pending_transaction_provider_id":"late"}'));
select pg_temp.sync(jsonb_build_array(pg_temp.tx('late','bank',-1)||'{"pending":true}'));
select ok((select removed_at is not null from ledger where provider_transaction_id='late'),'Late pending hidden');

select jsonb_build_object('category',:'dining','kind','merchant_contains','term',' MARKET ','priority',20,'active',true) as rule \gset
select ok(edit_category_rule(:'owner','plaid_sandbox',null,null,'save_rule',:'rule'),'Create a rule');
select ok((select category_key='dining' and category_source='rule' from ledger where provider_transaction_id='market'),
  'Contains rule applies to history');
select ok(edit_category_rule(:'owner','plaid_sandbox',null,null,'save_rule',:'rule'::jsonb||
  jsonb_build_object('kind','merchant_exact','term','Test market','category',:'housing','priority',1)),'Create higher priority rule');
select is((select category_key from ledger where provider_transaction_id='market'),'housing','Normalized exact match wins');
select ok(pg_temp.action('market','edit',:'edits'::jsonb||jsonb_build_object('category',:'groceries','flow','auto')),
  'Owner category override');
select ok(edit_category_rule(user_id,provider,id,updated_at,'delete_rule','{}'),'Delete rule')
 from category_rules where user_id=:'owner' and priority=1;
select is((select category_key from ledger where provider_transaction_id='market'),'groceries','Manual category survives rule change');

select pg_temp.sync(jsonb_build_array(pg_temp.tx('a','bank',-300,'Internal transfer'),
 pg_temp.tx('b','save',300,'Internal transfer'),pg_temp.tx('c','invest',300,'Transfer from checking')));
select is((select count(*) from transfer_candidates where user_id=:'owner' and not rejected),2::bigint,'Ambiguous choices');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select is((select count(*) from transfer_candidates),2::bigint,'Owner sees possible pairs');
select is((select count(*) from connected_ledger where amount='300' and review),2::bigint,
 'Review feed includes the ambiguous entries with exact amounts');
select ok(not exists(select 1 from connected_ledger where pending),'Superseded rows stay out of mobile feed');
reset role;
select ok(pg_temp.action('a','confirm',jsonb_build_object('other',id,'otherVersion',updated_at)),'Confirm a suggestion')
 from ledger where provider_transaction_id='b';
select pg_temp.sync(jsonb_build_array(pg_temp.tx('b','save',301,'Internal transfer')));
select ok((select transfer_conflict and cashflow_source='manual' from ledger where provider_transaction_id='a'),
  'Manual pair remains and shows a conflict');
select ok(pg_temp.action('a','unlink','{}'),'Unlink both sides');
select is((select count(*) from ledger where provider_transaction_id in ('a','b') and transfer_group_id is not null),
  0::bigint,'No orphaned link');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('d','bank',-3010),pg_temp.tx('e','save',3010)));
select ok(pg_temp.action('d','reject',jsonb_build_object('other',id,'otherVersion',updated_at)),'Reject a suggestion')
 from ledger where provider_transaction_id='e';
select * from private.backfill_ledger(:'owner','plaid_sandbox');
select * from private.backfill_ledger(:'owner','plaid_sandbox');
select is((select count(*) from transfer_candidates where user_id=:'owner' and rejected),1::bigint,'Rejection survives backfill');
select is((select count(*) from transfer_candidates where user_id=:'owner' and not rejected),0::bigint,'Rejected match stays hidden');
select is((select count(*) from ledger where provider_transaction_id in ('p','post') and removed_at is null),1::bigint,
 'Exactly one surviving entry after repeated backfill');
select ok(not edit_connected_transaction(:'stranger',provider,id,updated_at,'edit',:'edits')
 and not edit_connected_transaction(user_id,'plaid',id,updated_at,'edit',:'edits')
 and not edit_connected_transaction(user_id,provider,id,updated_at-interval '1 second','edit',:'edits'),
 'Wrong owner, provider and stale versions refused') from ledger where provider_transaction_id='market';
select pg_temp.sync(jsonb_build_array(
  pg_temp.tx('old','bank',-799,'Shop')||'{"pending":true}',
  pg_temp.tx('final','bank',-800,'Shop')||'{"pending_transaction_provider_id":"old"}',
  pg_temp.tx('tax','bank',8800,'Tax return','INCOME'),
  pg_temp.tx('same-a','bank',-1600,'Internal transfer'),
  pg_temp.tx('same-b','bank',1600,'Internal transfer'),
  pg_temp.tx('currency','card',1600,'Payment received')||'{"currency_code":"CAD"}',
  pg_temp.tx('far','save',1600,'Internal transfer')||'{"transaction_date":"2026-12-05"}',
  pg_temp.tx('large-a','bank',-9007199254740993,'Transfer out','TRANSFER_OUT','TRANSFER_OUT_ACCOUNT_TRANSFER'),
  pg_temp.tx('large-b','save',9007199254740993,'Transfer in','TRANSFER_IN','TRANSFER_IN_ACCOUNT_TRANSFER')
));
select is((select count(*) from ledger where provider_transaction_id in ('old','final') and removed_at is null),1::bigint,
 'Same-batch pending row is retired');
select is((select cashflow_type from ledger where provider_transaction_id='tax'),'income','Tax return is not a purchase refund');
select is((select count(*) from ledger where abs(amount_minor)=1600 and transfer_group_id is not null),0::bigint,
 'Same account, different currency and distant dates cannot match');
select is((select count(*) from ledger where abs(amount_minor)=9007199254740993 and transfer_group_id is not null),2::bigint,
 'Large exact transfers link without converting to floating point');
select pg_temp.sync(jsonb_build_array(pg_temp.tx('large-a','bank',-9007199254740993)||'{"operation":"removed"}'));
select ok((select transfer_group_id is null and cashflow_type='adjustment' from ledger where provider_transaction_id='large-b'),
 'Removed automatic counterpart invalidates the surviving link');
select ok(edit_category_rule(:'owner','plaid_sandbox',null,null,'save_rule',:'rule'::jsonb||
 jsonb_build_object('kind','description_contains','term','SHOP')),'Add description rule');
select is((select category_key from ledger where provider_transaction_id='final'),'dining','Description rule applies');
select account_id as bank from ledger where provider_transaction_id='final' \gset
select jsonb_build_object('category',:'housing','kind','account','priority',1,'account',:'bank','active',true) as by_account \gset
select ok(edit_category_rule(:'owner','plaid_sandbox',null,null,'save_rule',:'by_account'),'Add account rule');
select is((select category_key from ledger where provider_transaction_id='final'),'housing','Account rule applies');
select ok(edit_category_rule(user_id,provider,id,updated_at,'save_rule',:'by_account'::jsonb||'{"active":false}'),'Disable rule')
  from category_rules where account_id=:'bank';
select is((select category_key from ledger where provider_transaction_id='final'),'dining','Disabling rule restores next match');
select ok(not edit_category_rule(:'owner','plaid',null,null,'save_rule',:'by_account'),'Rules cannot cross environments');
select ok(not has_function_privilege('authenticated','public.edit_connected_transaction(uuid,text,uuid,timestamptz,text,jsonb)','execute')
 and not has_function_privilege('anon','public.edit_category_rule(uuid,text,uuid,timestamptz,text,jsonb)','execute')
 and not has_table_privilege('authenticated','public.category_rules','update'),'No direct client mutations');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'stranger',true);
select is((select count(*) from connected_ledger),0::bigint,'The ledger view respects underlying RLS');
select is((select count(*) from category_rules),0::bigint,'Rules are private to owner');
select is((select count(*) from transfer_candidates),0::bigint,'Candidates are private to owner');
reset role;
select pg_temp.sync(jsonb_build_array(
  pg_temp.tx('contribution','bank',-25450,'Brokerage funding','TRANSFER_OUT','TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS'),
  pg_temp.tx('withdrawal','bank',8100,'Brokerage withdrawal','TRANSFER_IN','TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS')
));
select is((select count(*) from ledger where provider_transaction_id in ('contribution','withdrawal')
  and cashflow_type='transfer'),2::bigint,'Both directions of brokerage funding are transfers');
select ok(not exists(select from budget_entries b join ledger l on l.id=b.id
  where l.provider_transaction_id in ('contribution','withdrawal','buy')),'Investments and brokerage funding stay out of budgets');
select * from finish();
rollback;
