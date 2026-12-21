begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000011', 'link-owner@example.test'),
  ('00000000-0000-0000-0000-000000000012', 'link-other@example.test');

select ok(not has_schema_privilege('authenticated', 'private', 'USAGE'),
  'The private schema is inaccessible to authenticated clients');
select ok(not has_table_privilege('service_role', 'private.plaid_items', 'SELECT'),
  'Item ciphertext is accessed through narrowly scoped operations');

set local role service_role;

select create_plaid_link_attempt('00000000-0000-0000-0000-000000000011', now() + interval '30 minutes') as attempt \gset

select is(claim_plaid_link_attempt('00000000-0000-0000-0000-000000000012', :'attempt', true)->>'status',
  'restart', 'Another owner cannot claim an attempt');
select is(claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'attempt', true)->>'status',
  'exchange', 'The first submission claims the exchange');
select is(claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'attempt', true)->>'status',
  'busy', 'A second submission cannot claim the exchange again');

select create_plaid_link_attempt('00000000-0000-0000-0000-000000000011', now() - interval '1 second') as expired \gset
select is(claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'expired', true)->>'status',
  'restart', 'Expired attempts cannot be exchanged');

select throws_ok(format(
  $$select save_plaid_link_item('00000000-0000-0000-0000-000000000012', %L, 'item-one', 'sealed-value')$$,
  :'attempt'
), 'P0001', 'Invalid Plaid link attempt', 'A different owner cannot checkpoint an Item');
select save_plaid_link_item('00000000-0000-0000-0000-000000000011', :'attempt', 'item-one', 'sealed-value');
select is(
  claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'attempt', false),
  '{"status":"discover","item_id":"item-one","ciphertext":"sealed-value"}'::jsonb,
  'A retry after exchange resumes discovery with the saved encrypted token'
);
select is(
  claim_plaid_link_attempt('00000000-0000-0000-0000-000000000012', :'attempt', false),
  '{"status":"restart"}'::jsonb,
  'A different owner cannot read the checkpoint'
);

select throws_ok(format(
  $$select finish_plaid_account_discovery('00000000-0000-0000-0000-000000000011', %L, 'ins_1', 'Bank',
    '[{"provider_account_id":"bad","name":"Bad row","type":"credit","current_balance_minor":"invalid"}]')$$,
  :'attempt'
), '22P02', null, 'A malformed account rolls back discovery');
select is((select count(*) from institutions), 0::bigint, 'Failed discovery leaves no partial institution');
select is(claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'attempt', false)->>'status',
  'discover', 'Failed discovery leaves the checkpoint available');

select finish_plaid_account_discovery('00000000-0000-0000-0000-000000000011', :'attempt', 'ins_1', 'Bank', '[
  {"provider_account_id":"checking","name":"Checking","type":"depository","currency_code":"USD","current_balance_minor":"1234"},
  {"provider_account_id":"card","name":"Card","type":"credit","currency_code":"USD","current_balance_minor":"-42"},
  {"provider_account_id":"unofficial","name":"Other","type":"other"}
]');
select finish_plaid_account_discovery('00000000-0000-0000-0000-000000000011', :'attempt', 'ins_1', 'Bank', '[]');
select is(claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'attempt', true),
  '{"status":"ready"}'::jsonb, 'A completed attempt is safe to replay and returns no ciphertext');
select is((select count(*) from accounts where provider = 'plaid_sandbox'), 3::bigint,
  'Discovery persists each account once');
select is((select current_balance_minor from accounts where provider_account_id = 'card'), -42::bigint,
  'The database retains a signed liability balance');
select is((select currency_code from accounts where provider_account_id = 'unofficial'), null::text,
  'An account without an ISO currency is still discoverable');

update accounts set nickname = 'Daily', is_hidden = true where provider_account_id = 'checking';
select create_plaid_link_attempt('00000000-0000-0000-0000-000000000011', now() + interval '30 minutes') as relink \gset
select claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', :'relink', true);
select save_plaid_link_item('00000000-0000-0000-0000-000000000011', :'relink', 'item-two', 'second-sealed-value');
select finish_plaid_account_discovery('00000000-0000-0000-0000-000000000011', :'relink', 'ins_1', 'Bank', '[
  {"provider_account_id":"checking","name":"New provider name","type":"depository","currency_code":"USD","current_balance_minor":"5678"}
]');
select is((select count(*) from institutions where provider = 'plaid_sandbox'), 1::bigint,
  'Repeat discovery reuses the institution');
select is((select count(*) from accounts where provider_account_id = 'checking'), 1::bigint,
  'Repeat discovery reuses the account row');
select results_eq(
  $$select name, nickname, is_hidden, current_balance_minor from accounts where provider_account_id = 'checking'$$,
  $$values ('New provider name', 'Daily', true, 5678::bigint)$$,
  'Provider updates preserve account preferences'
);

reset role;
select is((select count(*) from private.plaid_item_accounts), 4::bigint, 'Each Item retains its account associations');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
select is((select count(*) from accounts where provider = 'plaid_sandbox'), 3::bigint, 'Owner can read Sandbox accounts');
select throws_ok($$select * from private.plaid_items$$, '42501', null, 'Owner cannot read Item credentials');
select throws_ok(
  $$select claim_plaid_link_attempt('00000000-0000-0000-0000-000000000011', gen_random_uuid(), true)$$,
  '42501', null, 'Clients cannot execute privileged linking operations'
);
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
select is((select count(*) from accounts where provider = 'plaid_sandbox'), 0::bigint, 'Another owner sees no linked accounts');

reset role;
select * from finish();
rollback;
