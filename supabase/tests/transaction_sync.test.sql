begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000041', 'sync@example.test'),
  ('00000000-0000-0000-0000-000000000042', 'other@example.test');
select '00000000-0000-0000-0000-000000000041' as owner_id \gset
select create_plaid_link_attempt(:'owner_id', now()+interval '1 hour') as attempt \gset
select claim_plaid_link_attempt(:'owner_id', :'attempt', true);
select save_plaid_link_item(:'owner_id', :'attempt', 'test-item', 'encrypted');
select id as item_id from private.plaid_items where plaid_item_id = 'test-item' \gset
select is((select sync_requested from private.plaid_items where id = :'item_id'), null::text,
  'No sync before account discovery');
select finish_plaid_account_discovery(:'owner_id', :'attempt', 'test-bank', 'Example',
  '[{"provider_account_id":"acct","name":"Checking","type":"depository"}]');
select is((select sync_requested from private.plaid_items where id = :'item_id'), 'initial',
  'Account discovery requests a first sync');
select ok(not has_table_privilege('authenticated','private.sync_runs','select'),
  'Run history is private');
select ok(not has_function_privilege('authenticated','public.claim_transaction_sync(uuid,text)','execute')
  and not has_function_privilege('anon','public.queue_plaid_webhook(text,text)','execute')
  and not has_function_privilege('authenticated',
    'public.complete_transaction_sync(uuid,text,text,integer,jsonb,text)','execute'),
  'Mobile clients cannot perform privileged operations');

-- pg_net only sends after commit. All test requests are rolled back.
select private.dispatch_transaction_sync('http://localhost/unused');
select dispatch_token as ticket from private.sync_runs where item_id = :'item_id' \gset
set local role service_role;
select claim_transaction_sync(:'ticket')->>'run_id' as run \gset
select is(claim_transaction_sync(:'ticket'),null::jsonb,'Dispatch ticket cannot be reused');
select queue_plaid_webhook('test-item');
select queue_plaid_webhook('test-item');
reset role;
select private.dispatch_transaction_sync('http://localhost/unused');
select is((select count(*) from private.sync_runs where item_id = :'item_id'),1::bigint,
  'An active lease prevents overlapping workers');
select complete_transaction_sync(:'run',null,'',1,'[]',null);
select ok((select transactions_initialized and transactions_cursor is null and sync_requested = 'webhook'
  from private.plaid_items where id = :'item_id'),
  'Empty initialization preserves a webhook received during the run');
select throws_ok(format($$select complete_transaction_sync(%L,null,'stale',1,'[]',null)$$, :'run'),
  'P0001','Inactive synchronization','Closed run cannot write again');

create function pg_temp.next_run() returns uuid language plpgsql as $$
declare token uuid;
begin
  perform private.dispatch_transaction_sync('http://localhost/unused');
  select r.dispatch_token into strict token from private.sync_runs r join private.plaid_items i
    on i.id = r.item_id where i.plaid_item_id = 'test-item' and r.status = 'queued';
  return (claim_transaction_sync(token)->>'run_id')::uuid;
end;
$$;
select pg_temp.next_run() as run \gset
select '{"operation":"added","provider_account_id":"acct","provider_transaction_id":"txn",
  "transaction_date":"2026-12-01","amount_minor":"-9007199254740993",
  "currency_code":"USD","pending":true}'::jsonb as purchase \gset
insert into accounts(user_id, provider, provider_account_id, name, type)
  values (:'owner_id','plaid_sandbox','different','Unassociated','depository');
select throws_ok(format($$select complete_transaction_sync(%L,null,'bad',1,%L,null)$$, :'run',
  jsonb_build_array(:'purchase'::jsonb, :'purchase'::jsonb||'{"provider_account_id":"different"}')),
  'P0001','Unmapped Item account','An unrelated account fails the entire batch');
select is((select count(*) from transactions where user_id=:'owner_id'),0::bigint,
  'Rows before the failure roll back');
select is((select transactions_cursor from private.plaid_items where id=:'item_id'),null::text,
  'Failed batch does not advance cursor');
select throws_ok(format($$select complete_transaction_sync(%L,null,'first',2,%L,null,
  '[{"account":"different","balance":"200","currency":"USD"}]')$$,:'run',jsonb_build_array(:'purchase'::jsonb)),
  'P0001','Invalid balance mapping','Unmapped balance rolls back cursor and ledger');
select is((select count(*) from transactions where user_id=:'owner_id'),0::bigint,'No partial transaction commit');
select complete_transaction_sync(:'run',null,'first',2,jsonb_build_array(:'purchase'::jsonb),null,
  '[{"account":"acct","balance":"9007199254740993","currency":"USD"}]');
select is((select balance_minor from balance_snapshots where user_id=:'owner_id'),9007199254740993::bigint,
  'Transaction completion snapshots exact current balance');
select is((select amount_minor from transactions where user_id=:'owner_id'),-9007199254740993::bigint,
  'Exact signed amount survives ingestion');
select is((select cashflow_source from transactions where user_id=:'owner_id'),'unclassified',
  'No classification by sign');
update transactions set merchant_name_override='Cafe',note='Keep',category_source='manual',
  category_id=(select id from categories where user_id=:'owner_id' and category_key='dining'),
  cashflow_type='transfer',cashflow_source='manual',transfer_group_id=gen_random_uuid(),
  excluded_from_budget=true where user_id=:'owner_id';
select queue_plaid_webhook('test-item');
select pg_temp.next_run() as run \gset
select throws_ok(format($$select complete_transaction_sync(%L,'stale','bad',1,'[]',null)$$, :'run'),
  'P0001','Invalid cursor or batch','Stale cursor rejected');
select complete_transaction_sync(:'run','first','second',1,jsonb_build_array(:'purchase'::jsonb,
  :'purchase'::jsonb||'{"operation":"modified","amount_minor":"-500","pending":false}'),null);
select is((select count(*) from transactions where user_id=:'owner_id'),1::bigint,'Replay is idempotent');
select ok((select amount_minor=-500 and not pending and merchant_name_override='Cafe' and note='Keep'
  and category_id is not null and category_source='manual' and cashflow_type='transfer'
  and cashflow_source='manual' and transfer_group_id is not null and excluded_from_budget
  from transactions where user_id=:'owner_id'),'Provider changes preserve manual edits');
select private.queue_sandbox_sync(:'item_id');
select complete_transaction_sync(pg_temp.next_run(),'second','third',1,
  jsonb_build_array(:'purchase'::jsonb||'{"operation":"removed"}',
                    :'purchase'::jsonb||'{"operation":"removed"}'),null);
select ok((select removed_at is not null and note='Keep' from transactions where user_id=:'owner_id'),
  'Repeated removals preserve edited history');
select private.queue_sandbox_sync(:'item_id');
select complete_transaction_sync(pg_temp.next_run(),'third','fourth',1,jsonb_build_array(:'purchase'::jsonb),null);
select ok((select removed_at is null and note='Keep' from transactions where user_id=:'owner_id'),
  'Reappearance restores the original transaction');
select private.queue_sandbox_sync(:'item_id');
select pg_temp.next_run() as run \gset
update private.sync_runs set lease_until = now()-interval '1 second' where id=:'run';
select private.dispatch_transaction_sync('http://localhost/unused');
select throws_ok(format($$select complete_transaction_sync(%L,'fourth','late',1,'[]',null)$$, :'run'),
  'P0001','Inactive synchronization','Expired worker cannot commit');
select is((select last_error_code from private.plaid_items where id=:'item_id'),'lease_expired',
  'Expired work is recorded for retry');
select private.queue_sandbox_sync(:'item_id');
select fail_transaction_sync(pg_temp.next_run(),'provider_error');
select ok((select sync_requested='retry' and sync_after>now() and transactions_cursor='fourth'
  from private.plaid_items where id=:'item_id'),'Retry backs off without losing the cursor');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000042';
select is((select count(*) from transactions),0::bigint,'Other users cannot see synced transactions');
reset role;
select * from finish();
rollback;
