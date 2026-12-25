begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'owner-one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'owner-two@example.test');

select is((select count(*) from profiles
  where user_id in ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002')), 2::bigint, 'Auth inserts provision profiles');
select is(
  (select count(*) from categories where category_key = 'uncategorized'
    and user_id in ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002')),
  2::bigint,
  'Each owner gets an Uncategorized category'
);

update categories set name = 'Food'
where user_id = '00000000-0000-0000-0000-000000000001' and category_key = 'groceries';
select lives_ok(
  $$select private.provision_user('00000000-0000-0000-0000-000000000001')$$,
  'Provisioning can be repeated'
);
select is(
  (select count(*) from categories where user_id = '00000000-0000-0000-0000-000000000001'),
  (select count(*) from categories where user_id = '00000000-0000-0000-0000-000000000002'),
  'Repeat provisioning does not duplicate categories'
);
select is(
  (select name from categories
    where user_id = '00000000-0000-0000-0000-000000000001' and category_key = 'groceries'),
  'Food',
  'Repeat provisioning preserves category names'
);

set local role service_role;

insert into institutions (id, user_id, provider, provider_institution_id, name) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
    'test', 'institution', 'Institution one'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002',
    'test', 'institution', 'Institution two');
insert into accounts (id, user_id, institution_id, provider, provider_account_id, name, type) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001', 'test', 'account', 'Account one', 'checking'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000002', 'test', 'account', 'Account two', 'checking');
insert into transactions (
  user_id, account_id, provider, provider_transaction_id, transaction_date, amount_minor, cashflow_type
) values
  ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
    'test', 'transaction', '2026-01-01', -1234, 'expense'),
  ('00000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002',
    'test', 'transaction', '2026-01-01', 1234, 'transfer');

select throws_ok(
  $$insert into accounts (user_id, institution_id, name, type)
    values ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002',
      'Cross-owner account', 'checking')$$,
  '23503', null, 'An account cannot reference another owner’s institution'
);
select throws_ok(
  $$insert into transactions (user_id, account_id, transaction_date, amount_minor, cashflow_type)
    values ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002',
      '2026-01-01', -100, 'expense')$$,
  '23503', null, 'A transaction cannot reference another owner’s account'
);
select throws_ok(
  $$update transactions
    set category_id = (select id from categories
      where user_id = '00000000-0000-0000-0000-000000000002' and category_key = 'groceries')
    where user_id = '00000000-0000-0000-0000-000000000001'$$,
  '23503', null, 'A transaction cannot reference another owner’s category'
);
select throws_ok(
  $$insert into transactions (
      user_id, account_id, provider, provider_transaction_id, transaction_date, amount_minor, cashflow_type
    ) values ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
      'test', 'transaction', '2026-01-01', -100, 'expense')$$,
  '23505', null, 'A provider transaction ID is unique within an owner and provider'
);
select throws_ok(
  $$insert into accounts (user_id, provider, provider_account_id, name, type)
    values ('00000000-0000-0000-0000-000000000001', 'test', 'account', 'Duplicate', 'checking')$$,
  '23505', null, 'A provider account ID is unique within an owner and provider'
);

set local role anon;

select throws_ok($$select * from profiles$$, '42501', null, 'Anonymous users cannot read profiles');
select throws_ok($$select * from institutions$$, '42501', null, 'Anonymous users cannot read institutions');
select throws_ok($$select * from accounts$$, '42501', null, 'Anonymous users cannot read accounts');
select throws_ok($$select * from categories$$, '42501', null, 'Anonymous users cannot read categories');
select throws_ok($$select * from transactions$$, '42501', null, 'Anonymous users cannot read transactions');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

select results_eq(
  $$select user_id from profiles$$,
  $$values ('00000000-0000-0000-0000-000000000001'::uuid)$$,
  'Authenticated users see their own profile'
);
select results_eq($$select name from institutions$$, $$values ('Institution one')$$, 'Institutions are owner-scoped');
select results_eq($$select name from accounts$$, $$values ('Account one')$$, 'Accounts are owner-scoped');
select results_eq(
  $$select distinct user_id from categories$$,
  $$values ('00000000-0000-0000-0000-000000000001'::uuid)$$,
  'Categories are owner-scoped'
);
select results_eq(
  $$select amount_minor, is_transfer from transactions$$, $$values (-1234::bigint, false)$$,
  'Transactions are owner-scoped and preserve signed amounts'
);
select is(
  (select count(*) from (values ('profiles'), ('institutions'), ('accounts'), ('categories'), ('transactions')) as tables(name)
    where has_table_privilege('authenticated', 'public.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')),
  0::bigint,
  'Authenticated users have no write privileges on any core table'
);
select throws_ok($$update profiles set display_name = 'changed'$$, '42501', null, 'An owner cannot write through the client');
select throws_ok(
  $$select private.provision_user('00000000-0000-0000-0000-000000000001')$$,
  '42501', null, 'Clients cannot call the private initializer'
);

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select results_eq(
  $$select amount_minor, is_transfer from transactions$$, $$values (1234::bigint, true)$$,
  'The second owner sees only their own transaction and transfer classification'
);

reset role;
select * from finish();
rollback;
