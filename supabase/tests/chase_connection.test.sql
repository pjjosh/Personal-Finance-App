begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select '00000000-0000-0000-0000-000000000051' as owner_id,
       'https://testproject.supabase.co/functions/v1/sync-transactions' as worker \gset
insert into auth.users (id,email) values (:'owner_id','chase@example.test');
select ok(not has_function_privilege('authenticated','public.production_link_state(uuid,text)','execute')
  and not has_function_privilege('anon','public.release_failed_link(uuid,uuid,boolean)','execute')
  and not has_table_privilege('authenticated','private.transaction_worker','select'),
  'Clients cannot inspect reservations or reconfigure the worker');
select is(production_link_state(:'owner_id',:'worker')->>'available','false','Local cron blocks live setup');
select throws_ok($$update private.transaction_worker set environment='production'$$,
  '23514',null,'Live worker cannot use local gateway');
update private.transaction_worker set environment='production', worker_url=:'worker';
select is(production_link_state(:'owner_id',:'worker')->>'available','true','Correct hosted worker enables setup');

select create_plaid_link_attempt(:'owner_id', now()+interval '1 hour') as sandbox,
  create_plaid_link_attempt(:'owner_id', now()+interval '1 hour','production') as live,
  create_plaid_link_attempt(:'owner_id', now()+interval '1 hour','production') as duplicate \gset
select is(claim_plaid_link_attempt(:'owner_id',:'live',true)->>'status','restart','Environment mismatch rejected');
select is(claim_plaid_link_attempt(:'owner_id',:'live',true,'production')->>'status','exchange','First exchange');
select is(claim_plaid_link_attempt(:'owner_id',:'duplicate',true,'production')->>'status','restart',
  'Overlapping attempts cannot create another live Item');
update private.plaid_link_attempts set claimed_at=now()-interval '2 minutes' where id=:'live';
select is(claim_plaid_link_attempt(:'owner_id',:'live',true,'production')->>'status','review',
  'A lost exchange result cannot trigger another exchange');
select release_failed_link(:'owner_id',:'live',false);
select is(claim_plaid_link_attempt(:'owner_id',:'duplicate',true,'production')->>'status','exchange',
  'Confirmed rejection frees the slot');
select claim_plaid_link_attempt(:'owner_id',:'sandbox',true);
select save_plaid_link_item(:'owner_id',:'sandbox','same-id','sealed');
select save_plaid_link_item(:'owner_id',:'duplicate','same-id','sealed','production');
select is(production_link_state(:'owner_id',:'worker')->>'resume',:'duplicate','Can resume after losing device state');
select throws_ok(format($$select finish_plaid_account_discovery(%L,%L,'other','Other','[]','production')$$,
  :'owner_id',:'duplicate'),'P0001','Expected Chase accounts','Other banks cannot enter live ledger');
select '[{"provider_account_id":"same-account","name":"Checking","type":"depository","currency_code":"USD",
         "current_balance_minor":"1234"}]' as accounts \gset
select finish_plaid_account_discovery(:'owner_id',:'sandbox','ins_56','Chase',:'accounts');
select finish_plaid_account_discovery(:'owner_id',:'duplicate','ins_56','Chase',:'accounts','production');
select is((select count(*) from accounts where user_id=:'owner_id'),2::bigint,'Same provider account IDs stay separate');
select is(production_link_state(:'owner_id',:'worker')->>'linked','true','Completed Item disables linking');
select throws_ok(format($$select release_failed_link(%L,%L,true)$$,:'owner_id',:'duplicate'),
  'P0001','Cannot release this attempt','Cleanup cannot remove an imported Item');

select throws_ok($$insert into private.plaid_item_accounts(user_id,item_id,account_id)
  select i.user_id,i.id,a.id from private.plaid_items i join accounts a on i.user_id=a.user_id
  where i.environment='production' and a.provider='plaid_sandbox'$$,
  'P0001','Unmatched Item account provider','Mappings cannot cross environments');
select private.dispatch_transaction_sync(worker_url,environment) from private.transaction_worker;
select is((select count(*) from private.sync_runs where user_id=:'owner_id'),1::bigint,'Only the configured environment runs');
select dispatch_token as ticket from private.sync_runs where user_id=:'owner_id' \gset
select is(claim_transaction_sync(:'ticket'),null::jsonb,'Sandbox cannot consume live ticket');
select claim_transaction_sync(:'ticket','production')->>'run_id' as run \gset
select '[{"operation":"added","provider_account_id":"same-account","provider_transaction_id":"txn",
  "transaction_date":"2026-12-01","amount_minor":"-501","currency_code":"USD","pending":true}]' as changes \gset
select complete_transaction_sync(:'run',null,'first',1,:'changes',null);
select private.queue_sandbox_sync();
select queue_plaid_webhook('same-id','sandbox');
select ok((select sync_requested is null and last_webhook_at is null from private.plaid_items
  where user_id=:'owner_id' and environment='production'),'Sandbox retries and webhooks cannot queue Production');
select queue_plaid_webhook('same-id','production');
select queue_plaid_webhook('same-id','production');
select private.dispatch_transaction_sync(:'worker','production');
select dispatch_token as ticket from private.sync_runs where user_id=:'owner_id' and status='queued' \gset
select claim_transaction_sync(:'ticket','production')->>'run_id' as run \gset
select complete_transaction_sync(:'run','first','second',1,:'changes',null);
select is((select count(*) from transactions where user_id=:'owner_id'),1::bigint,'Live replay stays idempotent');
select ok((select t.provider='plaid' and a.provider='plaid' and t.amount_minor=-501 and t.pending
  and t.cashflow_source='unclassified' and t.cashflow_type='adjustment'
  from transactions t join accounts a on a.id=t.account_id where t.user_id=:'owner_id'),
  'Live rows use the correct account and remain unclassified');
select private.queue_chase_sync(:'owner_id');
select is((select sync_requested from private.plaid_items where user_id=:'owner_id' and environment='production'),
  'manual','Scoped Production retry');
select * from finish();
rollback;
