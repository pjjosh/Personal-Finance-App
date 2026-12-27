begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner_id,gen_random_uuid() as stranger,
 'http://kong:8000/functions/v1/sync-transactions' as worker,
 '[{"provider_account_id":"fund","name":"401k","type":"investment","subtype":"401k","currency_code":"USD"}]' as discovery,
 '{"stream":"holdings","pages":1,"total":2,"accounts":[{"account":"fund","currency":"USD","balance":"6025"}],
 "securities":[{"security":"s","name":"Index fund","cash":false}],
 "rows":[{"account":"fund","security":"s","currency":"USD","quantity":"0.123456789012345678","value":"25","basis":"23"},
         {"account":"fund","security":"s","currency":"USD","quantity":"3","value":"6000"}]}' as positions,
 jsonb_build_object('stream','activity','pages',1,'total',1,'accounts','[{"account":"fund"}]'::jsonb,
 'securities','[]'::jsonb,'rows',jsonb_build_array(jsonb_build_object('transaction_id','trade','account','fund',
 'security','s','date',current_date,'kind','buy','amount','-500','currency','USD'))) as activity \gset
insert into auth.users(id,email) values(:'owner_id','invest@example.test'),(:'stranger','other@example.test');
select ok(not has_function_privilege('authenticated','public.claim_investment_sync(uuid,text)','execute')
  and not has_function_privilege('anon','public.reserve_investment_link(uuid,text,text)','execute')
  and not has_table_privilege('authenticated','private.investment_queue','select'),'Workers and queue private');
select is(reserve_investment_link(:'owner_id','production',:'worker'),null::jsonb,'No live investment linking');
select reserve_investment_link(:'owner_id','sandbox',:'worker')->>'id' as attempt \gset
select publish_hosted_link(:'attempt',repeat('8',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket) as job from private.hosted_links where attempt_id=:'attempt' \gset
select is(:'job'::jsonb->>'product','investments','Investment request survives reservation');
select (:'job'::jsonb->>'lease')::uuid as lease \gset
select begin_hosted_exchange(:'lease','ins_test');
select checkpoint_hosted_item(:'lease','simulated','v1.test');
select finish_hosted_job(:'lease','ready','ins_test','Fidelity',:'discovery');
select id as item from private.plaid_items where link_attempt_id=:'attempt' \gset
select id as account from public.accounts where user_id=:'owner_id' \gset
update public.accounts set nickname='My retirement' where id=:'account';
select queue_plaid_webhook('simulated','sandbox');
select private.dispatch_transaction_sync(:'worker','sandbox');
select is((select count(*) from private.sync_runs where item_id=:'item'),0::bigint,'No ledger worker for investments');
select private.dispatch_investments();
select dispatch_token as ticket from private.sync_runs where item_id=:'item' and finished_at is null \gset
select is(claim_transaction_sync(:'ticket','sandbox'),null::jsonb,'Wrong worker cannot consume ticket');
select is(claim_investment_sync(:'ticket','production'),null::jsonb,'Environment isolated');
select claim_investment_sync(:'ticket','sandbox') as work \gset
select is(claim_investment_sync(:'ticket','sandbox'),null::jsonb,'Single use');
select is(:'work'::jsonb->>'stream','holdings','Holdings queued at discovery');
select complete_investment_sync((:'work'::jsonb->>'run_id')::uuid,:'positions',null);
select is((select quantity from holdings),3.123456789012345678,'Exact aggregated retirement quantity');
select ok((select cost_basis_minor is null and institution_value_minor=6025 from holdings),'Partial basis stays unknown');
select ok((select nickname='My retirement' and current_balance_minor=6025 from accounts where id=:'account'),'Balance, nickname');
select is((select balance_minor from balance_snapshots where account_id=:'account'),6025::bigint,'Holdings update snapshots the account');
set local request.jwt.claim.sub=:'owner_id';
select is(get_net_worth('plaid_sandbox')->>'total','6025','Position values are not added twice');
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox') as work from private.sync_runs where finished_at is null \gset
select is((:'work'::jsonb->>'start')::date,(current_date-interval '24 months')::date,'Initial history range');
select queue_investment_webhook('sandbox','simulated','activity',true);
select queue_investment_webhook('sandbox','simulated','activity',false);
select complete_investment_sync((:'work'::jsonb->>'run_id')::uuid,:'activity',null);
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox') as work from private.sync_runs where finished_at is null \gset
select is((:'work'::jsonb->>'start')::date,(current_date-interval '24 months')::date,'Historical update not lost during run');
select complete_investment_sync((:'work'::jsonb->>'run_id')::uuid,:'activity',null);
select is((select count(*) from investment_transactions),1::bigint,'Replay preserves one trade');
select is((select count(*) from monthly_summaries),0::bigint,'No budget effects');
select is((select count(*) from transactions),0::bigint,'No duplicate ledger rows');
select throws_ok(format('select complete_investment_sync(%L,%L,null)',:'work'::jsonb->>'run_id',:'activity'),
  'P0001','Inactive synchronization','Lost commit response cannot replay the same run');
select throws_ok(format('update holdings set provider=%L where account_id=%L','plaid',:'account'),
  '23503',null,'Provider scope enforced by foreign keys');
select set_config('request.jwt.claim.sub',:'owner_id',true);
set local role authenticated;
select is((select health from investment_status('plaid_sandbox')),'healthy','Owner sees health');
select is((select count(*) from investment_status('plaid')),0::bigint,'No cross-environment status');
select is((select count(*) from holdings h join securities s on h.security_id=s.id),1::bigint,'Owner reads positions');
select ok(not has_table_privilege('authenticated','holdings','INSERT, UPDATE, DELETE') and
  not has_table_privilege('authenticated','securities','INSERT, UPDATE, DELETE') and
  not has_table_privilege('authenticated','investment_transactions','INSERT, UPDATE, DELETE'),'Read only');
select set_config('request.jwt.claim.sub',:'stranger',true);
select ok(not exists(select from holdings) and not exists(select from investment_transactions)
  and not exists(select from securities) and not exists(select from investment_status('plaid_sandbox')),'RLS and status isolation');
reset role;

select reserve_hosted_link(:'owner_id','sandbox',:'worker',:'item')->>'id' as repair \gset
select publish_hosted_link(:'repair',repeat('9',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket) as repair_job from private.hosted_links where attempt_id=:'repair' \gset
select is(:'repair_job'::jsonb->>'product','investments','Update mode follows original product');
select finish_hosted_job((:'repair_job'::jsonb->>'lease')::uuid,'ready','ins_test','Fidelity',:'discovery');
select is((select count(*) from private.investment_queue where item_id=:'item' and requested='manual'),2::bigint,
  'Repair requeues both streams without replacing the Item');
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox')->>'run_id' as run from private.sync_runs where finished_at is null \gset
select id as position_id from holdings \gset
select complete_investment_sync(:'run',:'positions',null);
select is((select id from holdings),:'position_id'::uuid,'Replay updates the existing holding in place');
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox')->>'run_id' as run from private.sync_runs where finished_at is null \gset
select complete_investment_sync(:'run',:'activity',null);

select queue_investment_webhook('sandbox','simulated','holdings',false);
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox')->>'run_id' as run from private.sync_runs where finished_at is null \gset
select throws_ok(format('select complete_investment_sync(%L,%L,null)',:'run',
  replace(:'positions','fund','wrong')),'P0001','Incomplete investment accounts','Bad mapping rejected');
select is((select count(*) from holdings),1::bigint,'Failure preserves prior data');
select complete_investment_sync(:'run',:'positions'::jsonb || '{"total":0,"rows":[]}',null);
select is((select count(*) from holdings),0::bigint,'Sold position disappears');
select is((select count(*) from investment_transactions where removed_at is null),1::bigint,'History retained');
select queue_investment_webhook('sandbox','simulated','activity',false);
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox') as work from private.sync_runs where finished_at is null \gset
select is((:'work'::jsonb->>'start')::date,current_date-30,'Overlap for incremental updates');
select complete_investment_sync((:'work'::jsonb->>'run_id')::uuid,:'activity'::jsonb||'{"total":0,"rows":[]}',null);
select ok((select removed_at is not null from investment_transactions),'Cancellation preserved in history');
select private.queue_sandbox_sync(:'item');
select private.dispatch_investments();
select claim_investment_sync(dispatch_token,'sandbox')->>'run_id' as run from private.sync_runs where finished_at is null \gset
select fail_investment_sync(:'run','login_required');
select private.dispatch_investments();
select ok(not exists(select from private.sync_runs where finished_at is null),'Login required pauses both streams');
select item_attention('sandbox','simulated',null);
select private.dispatch_investments();
select ok(exists(select from private.sync_runs where finished_at is null),'Repair resumes investment sync');
update private.sync_runs set lease_until=now()-interval '1 second' where finished_at is null;
select private.dispatch_transaction_sync(:'worker','sandbox');
select private.dispatch_investments();
select ok(exists(select from private.investment_queue where last_error='lease_expired' and requested='retry'),'Expired lease retried');
select ok((select transactions_cursor is null and sync_requested is null from private.plaid_items where id=:'item'),'Cursor untouched');
select * from finish();
rollback;
