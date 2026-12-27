begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner,gen_random_uuid() as stranger,gen_random_uuid() as cash,
  gen_random_uuid() as card,gen_random_uuid() as fund,gen_random_uuid() as foreign_id \gset
insert into auth.users(id,email) values(:'owner','history@example.test'),(:'stranger','other@example.test');
update profiles set timezone='America/Chicago' where user_id=:'owner';
select (now() at time zone 'America/Chicago')::date as today \gset
insert into accounts(id,user_id,provider,provider_account_id,name,type,current_balance_minor,balance_as_of)
  values(:'cash',:'owner','plaid','cash','Cash','depository',100,'2026-03-05T12:00Z'),
    (:'card',:'owner','plaid','card','Card','credit',-200000,null),
    (:'fund',:'owner','plaid','fund','Fund','investment',7200000,null),
    (gen_random_uuid(),:'owner','plaid_sandbox','cash','Test','depository',9007199254740993,null),
    (gen_random_uuid(),:'stranger','plaid','cash','Other','depository',-123,null);
update accounts set current_balance_minor=1200000,balance_as_of='2026-03-08T12:00Z' where id=:'cash';
update accounts set current_balance_minor=1,balance_as_of='2026-03-06T12:00Z' where id=:'cash';
select is((select current_balance_minor from accounts where id=:'cash'),1200000::bigint,'Older input is ignored');
select private.capture_daily_balance_snapshots();
select private.capture_daily_balance_snapshots();
select is((select balance_minor from balance_snapshots where account_id=:'cash' and snapshot_date=:'today'),
  1200000::bigint,'One updated daily snapshot survives repeated sweeps');
select private.capture_daily_balance_snapshots(:'cash','2024-03-10 05:59Z');
select private.capture_daily_balance_snapshots(:'cash','2024-03-10 06:00Z');
select private.capture_daily_balance_snapshots(:'cash','2024-03-11 04:59Z');
select private.capture_daily_balance_snapshots(:'cash','2024-03-11 05:00Z');
select is((select count(*) from balance_snapshots where account_id=:'cash' and snapshot_date between
  '2024-03-09' and '2024-03-11'),3::bigint,'Local calendar days across DST');
select is((select count(distinct observed_at) from balance_snapshots where account_id=:'cash'),
  1::bigint,'Quiet days preserve observation time');
select ok(exists(select from cron.job where jobname='daily-balance-snapshots' and active),'Capture scheduled');
select ok(not has_function_privilege('authenticated','private.capture_daily_balance_snapshots(uuid,timestamptz)','execute')
  and not has_function_privilege('authenticated','public.complete_transaction_sync(uuid,text,text,integer,jsonb,text,jsonb)','execute')
  and not has_table_privilege('anon','public.balance_snapshots','select')
  and not has_function_privilege('anon','public.get_net_worth(text,text,uuid)','execute')
  and not has_table_privilege('authenticated','public.balance_snapshots','insert,update,delete'),'Restricted access');
select throws_ok(format($$insert into balance_snapshots(user_id,provider,account_id,snapshot_date,balance_minor,currency_code)
  values (%L,'plaid_sandbox',%L,'2020-01-01',0,'USD')$$,:'owner',:'cash'),'23503',null,'Provider cannot drift');
set local role authenticated;
set local request.jwt.claim.sub=:'owner';
select is(get_net_worth('plaid')->>'total','8200000','Signed checking, retirement and card total');
select is(get_net_worth('plaid')->>'assets','8400000','Positive balances');
select is(get_net_worth('plaid')->>'liabilities','-200000','Signed liabilities');
select is(get_net_worth('plaid_sandbox')->>'total','9007199254740993','Isolated exact balance');
select is(get_net_worth('plaid','1M')->'points'->0->>'amount','8200000','History matches current');
select is(get_net_worth('plaid','1M',:'card')->'points'->0->>'amount','-200000','Single account');
select is(get_net_worth('plaid_sandbox','1M',:'cash'),null::jsonb,'Other environment unavailable');
select is(get_net_worth('plaid','bad'),null::jsonb,'Invalid range');
select is(get_net_worth('plaid','All')->'points'->3->>'segment','1','History gaps marked');
set local request.jwt.claim.sub=:'stranger';
select is((select count(*) from balance_snapshots),1::bigint,'Owner RLS');
select is(get_net_worth('plaid','All',:'cash'),null::jsonb,'No cross-owner account');
select is(get_net_worth('plaid_sandbox')->>'total',null::text,'No accounts is not zero');
reset role;
update accounts set is_hidden=true where id=:'card';
update accounts set is_active=false where id=:'fund';
insert into accounts(id,user_id,provider,provider_account_id,name,type,current_balance_minor,currency_code)
  values(:'foreign_id',:'owner','plaid','foreign','Foreign','depository',500,'CAD'),
        (gen_random_uuid(),:'owner','plaid','unknown','Unknown','depository',null,null);
set local role authenticated;
set local request.jwt.claim.sub=:'owner';
select is(get_net_worth('plaid')->>'total','1200000','Visible active profile currency only');
select is(get_net_worth('plaid')->>'included','1','Only known amounts contribute');
select is(get_net_worth('plaid')->>'accounts','3','Coverage includes unavailable balances');
select is(get_net_worth('plaid')->'points'->0->>'amount','1200000','Visibility applies to history');
select is(get_net_worth('plaid','1M',:'foreign_id')->>'currency','CAD','Individual foreign currency');
select is(get_net_worth('plaid','1M',:'card'),null::jsonb,'Hidden account unavailable');
reset role;
update accounts set current_balance_minor=null,currency_code=null where id=:'foreign_id';
select is(get_net_worth('plaid','1M',:'foreign_id')->'points'->0->>'amount','500',
  'Missing current currency does not erase individual history');
select is(get_net_worth('plaid','1M',:'foreign_id')->>'total',null::text,'Missing current balance stays unknown');
select private.capture_daily_balance_snapshots(:'cash',now()-interval '1 day');
update accounts set is_hidden=false where id=:'card';
select is(get_net_worth('plaid')->'points'->1->>'segment','1','Coverage changes break the chart line');
insert into balance_snapshots(user_id,provider,account_id,snapshot_date,balance_minor,currency_code)
  select :'owner','plaid',:'cash',:'today'::date-i,i,'USD' from generate_series(1,800) i
  on conflict do nothing;
select ok(jsonb_array_length(get_net_worth('plaid','All')->'points') <= 367,'Bounded long history');
select is(get_net_worth('plaid','All')->'points'->-1->>'date',:'today','Latest day remains');
select * from finish();
rollback;
