begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner_id,'https://testproject.supabase.co/functions/v1/sync-transactions' as worker \gset
insert into auth.users(id) values(:'owner_id');
update private.transaction_worker set environment='production',worker_url=:'worker';
select ok(not has_function_privilege('authenticated','public.reserve_live_investment_link(uuid,text,text,text)','execute'),
 'Reservation is server only');
select is(reserve_live_investment_link(:'owner_id','production',:'worker','ins_12'),null::jsonb,'Requires Chase');
select create_plaid_link_attempt(:'owner_id',now()+interval '1 hour','production') as chase \gset
select claim_plaid_link_attempt(:'owner_id',:'chase',true,'production');
select save_plaid_link_item(:'owner_id',:'chase','chase','v1.chase','production');
select finish_plaid_account_discovery(:'owner_id',:'chase','ins_56','Chase',
 '[{"provider_account_id":"c","name":"Credit","type":"credit"}]','production');
update private.plaid_items set transactions_cursor='keep' where plaid_item_id='chase';
select is(reserve_live_investment_link(:'owner_id','production',:'worker','ins_56'),null::jsonb,'Chase cannot be linked twice');
select is(reserve_live_investment_link(:'owner_id','production',:'worker','other'),null::jsonb,'Unknown broker rejected');
select is(reserve_live_investment_link(:'owner_id','sandbox',:'worker','ins_12'),null::jsonb,'Environment mismatch rejected');
select is(reserve_live_investment_link(:'owner_id','production','wrong','ins_12'),null::jsonb,'Wrong deployment rejected');

create function pg_temp.start_broker(owner_id uuid, worker text, bank text) returns uuid language plpgsql as $$
declare attempt uuid; job jsonb;
begin
  attempt := (reserve_live_investment_link(owner_id,'production',worker,bank)->>'id')::uuid;
  perform publish_hosted_link(attempt,repeat(attempt::text,2)::char(64),'v1.test',now()+interval '15 minutes');
  perform private.dispatch_hosted_links();
  select claim_hosted_job('production',ticket) into job from private.hosted_links where attempt_id=attempt;
  if job->>'institution' is distinct from bank or job->>'product' is distinct from 'investments'
    then raise exception 'Wrong product or bank'; end if;
  return (job->>'lease')::uuid;
end;
$$;
select pg_temp.start_broker(:'owner_id',:'worker','ins_12') as lease \gset
select ok(not begin_hosted_exchange(:'lease','wrong'),'Wrong institution blocked before exchange');
select pg_temp.start_broker(:'owner_id',:'worker','ins_12') as lease \gset
select is(reserve_live_investment_link(:'owner_id','production',:'worker','ins_11'),null::jsonb,'Concurrent linking blocked');
select ok(begin_hosted_exchange(:'lease','ins_12'),'Fidelity allowed');
select is(cardinality(private.available_investments(:'owner_id',:'worker')),1,'Claim occupies its slot before exchange');
select checkpoint_hosted_item(:'lease','fidelity','v1.fidelity');
select link_attempt_id as attempt from private.plaid_items where plaid_item_id='fidelity' \gset
select throws_ok(format($$select finish_plaid_account_discovery(%L,%L,'ins_11','Schwab','[]','production')$$,
  :'owner_id',:'attempt'),'P0001','Expected investment accounts','Enforce target on discovery');
select throws_ok(format($$select finish_plaid_account_discovery(%L,%L,'ins_12','Fidelity',
  '[{"provider_account_id":"c","name":"Collision","type":"investment"}]','production')$$,:'owner_id',:'attempt'),
  'P0001','Expected investment accounts','Protect the original account mapping');
select finish_hosted_job(:'lease','ready','ins_12','Fidelity',
 '[{"provider_account_id":"f","name":"Retirement","type":"investment","subtype":"401k"}]');
select is(reserve_live_investment_link(:'owner_id','production',:'worker','ins_12'),null::jsonb,'Duplicate Fidelity blocked');
select pg_temp.start_broker(:'owner_id',:'worker','ins_11') as lease \gset
select ok(begin_hosted_exchange(:'lease','ins_11'),'Schwab allowed independently');
select checkpoint_hosted_item(:'lease','schwab','v1.schwab');
select finish_hosted_job(:'lease','ready','ins_11','Charles Schwab',
 '[{"provider_account_id":"s","name":"Brokerage","type":"investment","subtype":"brokerage"}]');
select is(hosted_status(:'owner_id','production',:'worker')->'investment_targets','[]'::jsonb,'No further connections');
select is(jsonb_array_length(hosted_status(:'owner_id','production',:'worker')->'items'),3,'All three linked');
select is(production_link_state(:'owner_id',:'worker')->>'linked','true','Single Chase status preserved');
select private.queue_chase_sync(:'owner_id');
select is((select count(*) from private.investment_queue where requested='initial'),4::bigint,'Chase retries do not touch investment jobs');
select ok((select transactions_cursor='keep' and access_token_ciphertext='v1.chase' from private.plaid_items
 where plaid_item_id='chase'),'Chase cursor and credential preserved');
select id as item from private.plaid_items where plaid_item_id='schwab' \gset
select reserve_hosted_link(:'owner_id','production',:'worker',:'item')->>'id' as repair \gset
select publish_hosted_link(:'repair',repeat('b',64),'v1.test',now()+interval '15 minutes');
select private.dispatch_hosted_links();
select claim_hosted_job('production',ticket) as job from private.hosted_links where attempt_id=:'repair' \gset
select ok(:'job'::jsonb->>'institution'='ins_11' and :'job'::jsonb->>'product'='investments','Repair stays bound to Schwab');
select finish_hosted_job((:'job'::jsonb->>'lease')::uuid,'ready','ins_11','Charles Schwab',
 '[{"provider_account_id":"s","name":"Brokerage","type":"investment","subtype":"brokerage"}]');
select is((select count(*) from private.plaid_items),3::bigint,'Repair reuses its item');
select * from finish();
rollback;
