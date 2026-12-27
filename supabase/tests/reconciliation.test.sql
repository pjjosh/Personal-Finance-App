begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner_id, 'http://kong:8000/functions/v1/sync-transactions' as worker \gset
insert into auth.users(id,email) values(:'owner_id','reconcile@example.test');
select create_plaid_link_attempt(:'owner_id',now()+interval '1 hour') as attempt \gset
select claim_plaid_link_attempt(:'owner_id',:'attempt',true);
select save_plaid_link_item(:'owner_id',:'attempt','reconcile-item','encrypted');
select finish_plaid_account_discovery(:'owner_id',:'attempt','ins_test','Test Bank',
  '[{"provider_account_id":"cash","name":"Checking","type":"depository"}]');
select id as item from private.plaid_items where link_attempt_id=:'attempt' \gset
select ok(not has_function_privilege('authenticated','private.reconcile_items()','execute')
  and not has_function_privilege('service_role','private.reconcile_items()','execute'),'Cron only');
select is((select count(*) from cron.job where jobname='reconcile-items'),1::bigint,'One schedule');
select private.reconcile_items();
select is(sync_requested,'initial','Keep initial request') from private.plaid_items where id=:'item';
update private.plaid_items set sync_requested=null,last_transactions_sync_at=now(),transactions_cursor='original'
  where id=:'item';
select private.reconcile_items();
select is(sync_requested,null::text,'Skip fresh data') from private.plaid_items where id=:'item';
update private.plaid_items set last_transactions_sync_at=now()-interval '2 days',attention='login_required' where id=:'item';
select private.reconcile_items();
select is(sync_requested,null::text,'Login pauses work') from private.plaid_items where id=:'item';
update private.plaid_items set attention='consent_expiring',sync_requested='retry',sync_after=now()+interval '1 hour',
  sync_failures=3 where id=:'item';
select private.reconcile_items();
select ok(sync_requested='retry' and sync_after>now() and sync_failures=3,'Backoff survives')
  from private.plaid_items where id=:'item';
update private.plaid_items set sync_requested=null,sync_after=now() where id=:'item';
update private.transaction_worker set environment='production',worker_url='https://example.supabase.co/functions/v1/sync-transactions';
select private.reconcile_items();
select is(sync_requested,null::text,'Environment isolated') from private.plaid_items where id=:'item';
update private.transaction_worker set environment='sandbox',worker_url=:'worker';
select private.reconcile_items();
select private.reconcile_items();
select ok(sync_requested='reconcile' and transactions_cursor='original','Overdue even with consent warning')
  from private.plaid_items where id=:'item';
select private.dispatch_transaction_sync(:'worker');
select private.reconcile_items();
select is(sync_requested,null::text,'Skip active lease') from private.plaid_items where id=:'item';
select is((select count(*) from private.sync_runs where item_id=:'item' and reason='reconcile'),1::bigint,'One run');
select queue_plaid_webhook('reconcile-item');
select private.reconcile_items();
select is(sync_requested,'webhook','Preserve concurrent webhook') from private.plaid_items where id=:'item';

select reserve_investment_link(:'owner_id','sandbox',:'worker')->>'id' as inv \gset
select publish_hosted_link(:'inv',repeat('a',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket)->>'lease' as lease from private.hosted_links where attempt_id=:'inv' \gset
select begin_hosted_exchange(:'lease','ins_inv');
select checkpoint_hosted_item(:'lease','reconcile-invest','v1.test');
select finish_hosted_job(:'lease','ready','ins_inv','Brokerage',
  '[{"provider_account_id":"fund","name":"401k","type":"investment","currency_code":"USD"}]');
select id as investment from private.plaid_items where link_attempt_id=:'inv' \gset
update private.investment_queue set requested=null,full_history=false,
  last_success=case when stream='holdings' then now() else now()-interval '30 hours' end where item_id=:'investment';
select private.reconcile_items();
select private.reconcile_items();
select ok(requested='reconcile' and not full_history,'Incremental activity only')
  from private.investment_queue where item_id=:'investment' and stream='activity';
select is(requested,null::text,'No redundant holdings') from private.investment_queue where item_id=:'investment' and stream='holdings';
update private.investment_queue set last_success=null where item_id=:'investment';
select queue_investment_webhook('sandbox','reconcile-invest','activity',true);
select private.reconcile_items();
select ok(full_history,'Preserve requested full history') from private.investment_queue where item_id=:'investment' and stream='activity';
select is(requested,'reconcile','Recover missing holdings') from private.investment_queue where item_id=:'investment' and stream='holdings';
select * from finish();
rollback;
