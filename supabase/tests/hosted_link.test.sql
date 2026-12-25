begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select '00000000-0000-0000-0000-000000000071' as owner_id,
       '00000000-0000-0000-0000-000000000072' as other_id,
       'http://kong:8000/functions/v1/sync-transactions' as worker,
       '[{"provider_account_id":"acc","name":"Checking","type":"depository","currency_code":"USD",
          "current_balance_minor":"1234"}]' as accounts \gset
insert into auth.users (id,email) values (:'owner_id','hosted@example.test'),(:'other_id','other@example.test');
select ok(not has_table_privilege('authenticated','private.hosted_links','select') and
  not has_function_privilege('authenticated','public.reserve_hosted_link(uuid,text,text,uuid)','execute') and
  not has_function_privilege('anon','public.claim_hosted_job(text,uuid)','execute'),'Session data is server-only');
select is(reserve_hosted_link(:'owner_id','production',:'worker',null),null::jsonb,'Local cannot link live');
select reserve_hosted_link(:'owner_id','sandbox',:'worker',null)->>'id' as attempt \gset
select is(reserve_hosted_link(:'owner_id','sandbox',:'worker',null),null::jsonb,'No competing URL');
select publish_hosted_link(:'attempt',repeat('a',64),'v1.test',now()+interval '15 minutes');
select hosted_event('production',repeat('a',64),'bad','success');
select hosted_event('sandbox',repeat('a',64),'first','success');
select hosted_event('sandbox',repeat('a',64),'second','exited');
select is((select session_id from private.hosted_links where attempt_id=:'attempt'),'first','Only first matching webhook');
select private.dispatch_hosted_links();
select ticket from private.hosted_links where attempt_id=:'attempt' \gset
select is(claim_hosted_job('production',:'ticket'),null::jsonb,'Dispatch isolated by environment');
select claim_hosted_job('sandbox',:'ticket')->>'lease' as lease \gset
select is(claim_hosted_job('sandbox',:'ticket'),null::jsonb,'Single-use dispatch');
select ok(begin_hosted_exchange(:'lease','ins_1'),'Initial exchange reserved');
select ok(not begin_hosted_exchange(:'lease','ins_1'),'Duplicate exchange prevented');
select checkpoint_hosted_item(:'lease','item','v1.sealed');
update private.hosted_links set next_check=now() where attempt_id=:'attempt';
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket) as job from private.hosted_links where attempt_id=:'attempt' \gset
select ok(:'job'::jsonb->>'ciphertext'='v1.sealed' and :'job'::jsonb->>'encrypted_link' is null,
  'Lost response resumes at discovery, Link ciphertext cleared');
select finish_hosted_job((:'job'::jsonb->>'lease')::uuid,'ready','ins_1','Sandbox Bank',:'accounts');
select id as item from private.plaid_items where link_attempt_id=:'attempt' \gset
select ok((select sync_requested='initial' from private.plaid_items where id=:'item'),'Initial import queued');
select is(reserve_hosted_link(:'other_id','sandbox',:'worker',:'item'),null::jsonb,'Owner mismatch blocks repair');
select reserve_hosted_link(:'owner_id','sandbox',:'worker',null)->>'id' as duplicate \gset
select publish_hosted_link(:'duplicate',repeat('b',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket)->>'lease' as lease from private.hosted_links where attempt_id=:'duplicate' \gset
select ok(not begin_hosted_exchange(:'lease','ins_1'),'Same bank blocked before exchange even without webhook');
select item_attention('sandbox','item','login_required');
select private.dispatch_transaction_sync(:'worker','sandbox');
select is((select count(*) from private.sync_runs where item_id=:'item'),0::bigint,'Login error pauses sync');
update private.plaid_items set transactions_cursor='keep' where id=:'item';
select reserve_hosted_link(:'owner_id','sandbox',:'worker',:'item')->>'id' as repair \gset
select publish_hosted_link(:'repair',repeat('c',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket)->>'lease' as lease from private.hosted_links where attempt_id=:'repair' \gset
select ok(not begin_hosted_exchange(:'lease','ins_2'),'Repair cannot exchange');
select finish_hosted_job(:'lease','ready','ins_1','Sandbox Bank',:'accounts');
select ok((select transactions_cursor='keep' and attention is null and sync_requested='manual'
  and access_token_ciphertext='v1.sealed' from private.plaid_items where id=:'item'),'Repair keeps token, cursor and requeues');
select is((select count(*) from private.plaid_items where user_id=:'owner_id'),1::bigint,'Reauth reuses Item');
select ok(not (hosted_status(:'owner_id','sandbox',:'worker')::text like '%sealed%'),'Status omits ciphertext');
select reserve_hosted_link(:'owner_id','sandbox',:'worker',null)->>'id' as lost \gset
select publish_hosted_link(:'lost',repeat('d',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('sandbox',ticket)->>'lease' as lease from private.hosted_links where attempt_id=:'lost' \gset
select begin_hosted_exchange(:'lease','ins_2');
update private.hosted_links set next_check=now() where attempt_id=:'lost';
select private.dispatch_hosted_links();
select is((select state from private.hosted_links where attempt_id=:'lost'),'review','Ambiguous exchange stays locked');
select is(reserve_hosted_link(:'owner_id','sandbox',:'worker',null),null::jsonb,'Review blocks repeats');
select reserve_hosted_link(:'other_id','sandbox',:'worker',null)->>'id' as abandoned \gset
update private.plaid_link_attempts set expires_at=now() where id=:'abandoned';
select private.dispatch_hosted_links();
select is((select state from private.hosted_links where attempt_id=:'abandoned'),'expired','Creation failure releases slot');

select 'https://testproject.supabase.co/functions/v1/sync-transactions' as hosted \gset
update private.transaction_worker set worker_url=:'hosted',environment='production';
select reserve_hosted_link(:'other_id','production',:'hosted',null)->>'id' as live \gset
select publish_hosted_link(:'live',repeat('e',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('production',ticket)->>'lease' as lease from private.hosted_links where attempt_id=:'live' \gset
select ok(not begin_hosted_exchange(:'lease','ins_other'),'Production requires Chase before exchange');
select is((select state from private.hosted_links where attempt_id=:'live'),'wrong_bank','Wrong institution reported');
select ok((select claimed_at is null from private.plaid_link_attempts where id=:'live'),'No live exchange claimed');
select * from finish();
rollback;
