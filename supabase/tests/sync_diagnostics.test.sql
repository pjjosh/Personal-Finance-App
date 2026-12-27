begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner,gen_random_uuid() as stranger \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
select create_plaid_link_attempt(:'owner',now()+interval '1 hour') as attempt \gset
select claim_plaid_link_attempt(:'owner',:'attempt',true);
select save_plaid_link_item(:'owner',:'attempt','private-item','sealed');
select finish_plaid_account_discovery(:'owner',:'attempt','test','Example',
 '[{"provider_account_id":"cash","name":"Checking","type":"depository"}]');
select id as item from private.plaid_items where link_attempt_id=:'attempt' \gset
select ok(not has_function_privilege('anon','public.get_sync_diagnostics(text)','execute')
  and not has_function_privilege('anon','public.get_recent_activity(text)','execute'),'No anonymous access');
set local request.jwt.claim.sub=:'owner';
select is(health,'syncing','Initial queue') from get_sync_diagnostics('plaid_sandbox');
select private.dispatch_transaction_sync('http://localhost/unused');
select claim_transaction_sync(dispatch_token)->>'run_id' as run from private.sync_runs where item_id=:'item' \gset
select (now() at time zone timezone)::date as today from profiles where user_id=:'owner' \gset
select complete_transaction_sync(:'run',null,'secret-cursor',1,(select jsonb_agg(jsonb_build_object(
 'operation','added','provider_transaction_id','tx'||d,'provider_account_id','cash','amount_minor','-1234',
 'currency_code','USD','pending',false,'transaction_date',:'today'::date-d,'description_raw','Test'))
 from unnest(array[0,89,90]) d),null);
set local role authenticated;
select ok(health='healthy' and state='idle' and pages=1 and added=3 and institution='Example'
  and last_success is not null and to_jsonb(d)::text !~ 'private-item|secret-cursor|sealed|dispatch_token',
  'Owner sees sanitized successful run') from get_sync_diagnostics('plaid_sandbox') d;
select is(jsonb_array_length(get_recent_activity('plaid_sandbox')->'rows'),2,'90-day boundary');
select is(get_recent_activity('plaid_sandbox')#>>'{rows,0,amount}','-1234','Exact minor units');
select is((select count(*) from get_sync_diagnostics('plaid')),0::bigint,'Provider isolation');
set local request.jwt.claim.sub=:'stranger';
select ok(not exists(select from get_sync_diagnostics('plaid_sandbox')) and
  get_recent_activity('plaid_sandbox')->'rows'='[]'::jsonb,'Stranger isolated');
reset role;
set local request.jwt.claim.sub=:'owner';
update private.plaid_items set last_transactions_sync_at=now()-interval '6 days' where id=:'item';
select is(health,'stale','Stale success') from get_sync_diagnostics('plaid_sandbox');
update private.plaid_items set last_error_code='unsafe',sync_requested='retry',sync_after=now()+interval '1 hour' where id=:'item';
select ok(health='error' and error_code='sync_failed' and state='scheduled' and next_attempt>now(),
 'Failure allowlist and backoff') from get_sync_diagnostics('plaid_sandbox');
select item_attention('sandbox','private-item','login_required');
select ok(health='needs_attention' and state='paused' and next_attempt is null,'Login supersedes retry')
 from get_sync_diagnostics('plaid_sandbox');
update accounts set is_hidden=true where user_id=:'owner';
select ok(not exists(select from get_sync_diagnostics('plaid_sandbox')) and
 get_recent_activity('plaid_sandbox')->'rows'='[]'::jsonb,'Hidden accounts excluded');
select * from finish();
rollback;
