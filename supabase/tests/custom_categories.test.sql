begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner, gen_random_uuid() as stranger, gen_random_uuid() as bank,
  gen_random_uuid() as checking,date_trunc('month',current_date)::date as m \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
update profiles set timezone=current_setting('TimeZone') where user_id=:'owner';
select set_config('request.jwt.claim.sub',:'owner',true);

select ok(has_function_privilege('service_role','manage_category(uuid,text,uuid,timestamptz,text,jsonb)','execute')
  and not has_function_privilege('anon','manage_category(uuid,text,uuid,timestamptz,text,jsonb)','execute')
  and not has_function_privilege('authenticated','manage_category(uuid,text,uuid,timestamptz,text,jsonb)','execute')
  and not has_table_privilege('authenticated','categories','INSERT,UPDATE,DELETE'),'Only the service can manage categories');
select private.provision_user(:'owner');
select is((select count(*) from categories where user_id in (:'owner',:'stranger')
  and category_key='subscriptions_software' and name='Subscriptions & Software'),2::bigint,'Default once per owner');
create function pg_temp.change(cat uuid,action text,label text default null) returns jsonb language sql as $$
  select manage_category(auth.uid(),'plaid',cat,(select updated_at from categories where id=cat),action,
    case when label is null then '{}'::jsonb else jsonb_build_object('name',label) end)
$$;
select is(pg_temp.change(null,'create_category',label),null::jsonb,'Reject invalid label')
  from unnest(array['', '   ', repeat('a',61),E'a\nb']) label;
select is(pg_temp.change(id,'rename_category','Unknown'),null::jsonb,'Protected label cannot change')
  from categories where user_id=:'owner' and category_key in ('income','uncategorized');
select is(pg_temp.change(id,'archive_category'),null::jsonb,'Protected category stays active')
  from categories where user_id=:'owner' and category_key in ('income','uncategorized');
select pg_temp.change(null,'create_category','  Digital   tools  ')->>'id' as custom \gset
select is((select name from categories where id=:'custom'),'Digital tools','Canonical spacing');
select is(pg_temp.change(null,'create_category',' DIGITAL tools ')->>'duplicate','true','Case and spaces cannot bypass uniqueness');
select ok(manage_category(:'stranger','plaid',null,null,'create_category','{"name":"Digital tools"}') ? 'id','Distinct owners may share names');
select updated_at as version from categories where id=:'custom' \gset
select is(manage_category(:'stranger','plaid',:'custom',:'version','archive_category','{}'),null::jsonb,'Reject foreign ID');
select is(manage_category(:'owner','other',:'custom',:'version','archive_category','{}'),null::jsonb,'Reject invalid environment');
set local role authenticated;
select is((select count(*) from categories where name='Digital tools'),1::bigint,'RLS hides other catalogs');
reset role;

insert into institutions(id,user_id,provider,provider_institution_id,name) values(:'bank',:'owner','plaid','ins_56','Bank');
insert into accounts(id,user_id,institution_id,provider,provider_account_id,name,type)
  values(:'checking',:'owner',:'bank','plaid','checking','Checking','depository');
create function pg_temp.purchase(k text,merchant text,n bigint,c text default 'USD') returns void language sql as $$
  insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,currency_code,
    merchant_name_raw,description_raw,cashflow_type,cashflow_source,created_at)
  select auth.uid(),id,'plaid',k,current_date,n,c,merchant,merchant,'adjustment','unclassified',clock_timestamp()
  from accounts where user_id=auth.uid()
$$;
select pg_temp.purchase('ai'||i,'OpenAI',-1999) from generate_series(1,11) i;
select pg_temp.purchase('euro','OpenAI',-2099,'EUR');
select pg_temp.purchase('spotify','Spotify',-1234);
select pg_temp.purchase('receipt','Zelle payment from Friend',1000);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select id as software from categories where user_id=:'owner' and category_key='subscriptions_software' \gset
select id as music from categories where user_id=:'owner' and category_key='entertainment' \gset
select jsonb_build_object('kind','merchant_exact','term','OpenAI','category',:'software','flow','expense',
  'direction','outgoing','channel','other','priority',40,'active',true,'history',true) as draft \gset
create function pg_temp.rule(d jsonb,action text default 'preview_rule',rid uuid default null) returns jsonb language sql as $$
  select manage_payment_rule(auth.uid(),'plaid',rid,(select updated_at from category_rules where id=rid),action,d)
$$;
select pg_temp.rule(:'draft') as preview \gset
select is(jsonb_array_length(:'preview'::jsonb->'examples'),10,'Bounded examples');
select is(:'preview'::jsonb->'totals','[
  {"currency":"EUR","entries":1,"beforeSpending":"0","afterSpending":"2099","beforeIncome":"0","afterIncome":"0"},
  {"currency":"USD","entries":11,"beforeSpending":"0","afterSpending":"21989","beforeIncome":"0","afterIncome":"0"}]'::jsonb,
  'Full posted totals by currency beyond example cap');
select is((select count(*) from transactions where cashflow_source='rule'),0::bigint,'Preview never edits history');
select is(pg_temp.rule(:'draft'::jsonb||jsonb_build_object('stamp',:'preview'::jsonb->>'stamp'),'save_rule')->>'saved','true','Save previewed history');
select is((select count(*) from transactions where category_id=:'software' and cashflow_type='expense'),12::bigint,'OpenAI classification');
select is(get_budget_month('plaid',:'m')->>'posted','21989','Budget excludes foreign currency');
select is(get_insights('plaid',3)->'months'->2->'totals'->>'posted','21989','Insights agrees');
select :'draft'::jsonb||jsonb_build_object('term','Spotify','category',:'music','history',false) as spotify \gset
select is(pg_temp.rule(:'spotify','save_rule')->>'saved','true','Save future Spotify rule');
select pg_temp.purchase('spotify-next','Spotify',-1234);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select category_id from transactions where provider_transaction_id='spotify-next'),:'music'::uuid,'Future Spotify expense');
select isnt((select category_id from transactions where provider_transaction_id='spotify'),:'music'::uuid,'Old Spotify unchanged on replay');
select :'draft'::jsonb||jsonb_build_object('priority',10,'category',:'custom') as override \gset
select pg_temp.rule(:'override') as second \gset
select is(pg_temp.rule(:'override'::jsonb||jsonb_build_object('stamp',:'second'::jsonb->>'stamp'),'save_rule')->>'saved','true','Higher priority custom rule');
select is((select count(*) from transactions where category_id=:'custom'),12::bigint,'Custom assignment wins');

select jsonb_build_array(jsonb_build_object('category',:'custom','section','Fixed','target','25000')) as plan \gset
select ok(edit_budget(:'owner','plaid',:'m','USD',null,'save_budget',:'plan'),'Custom category budget line');
select jsonb_build_object('currency','USD','lines',jsonb_build_array(jsonb_build_object(
  'kind','category_only','amount','300','category',:'custom'))) as portion \gset
select ok(edit_reimbursements(user_id,provider,id,updated_at,'allocate',:'portion'),'Custom category offset')
  from transactions where provider_transaction_id='receipt';
select is(pg_temp.change(:'custom','rename_category','Software tools')->>'id',:'custom','Rename preserves ID');
select is(manage_category(:'owner','plaid',:'custom',:'version','archive_category','{}'),null::jsonb,'Stale archive rejected');
select is(pg_temp.change(:'custom','archive_category')->>'id',:'custom','Archive');
select is(pg_temp.change(null,'create_category','software tools')->>'duplicate','true','Archived name reserved');
select is(pg_temp.rule(:'override'),null::jsonb,'No new rule against archived ID');
select pg_temp.purchase('during','OpenAI',-99);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select category_id from transactions where provider_transaction_id='during'),:'software'::uuid,'Archived rule skipped on new imports');
select is((select count(*) from transactions where category_id=:'custom'),12::bigint,'Replay retains prior rule assignments');
select is((select category from connected_ledger where id=(select id from transactions where provider_transaction_id='ai1')),'Software tools','Activity uses current label');
select ok((select count(*)=1 from reimbursement_allocations where category_id=:'custom' and status='confirmed'),'Confirmed offset retained');
select x as prior from jsonb_array_elements(get_budget_month('plaid',:'m')->'categories') x where x->>'id'=:'custom' \gset
select ok(:'prior'::jsonb @> '{"archived":true,"name":"Software tools","posted":"21689","target":"25000","offsets":"300"}','Historical budget keeps target, charges and offsets');
select ok(not edit_budget(:'owner','plaid',(:'m'::date+interval '1 month')::date,'USD',null,'save_budget',:'plan'),'No new archived lines');
select ok(not edit_budget(:'owner','plaid',(:'m'::date+interval '1 month')::date,'USD',null,'copy_previous_month','[]'),'No empty archived copy');
select ok(not edit_connected_transaction(user_id,provider,id,updated_at,'edit',jsonb_build_object(
  'category',:'custom','flow','auto','note','','merchant','')),'No new manual archived assignments')
  from transactions where provider_transaction_id='during';
select ok(not edit_reimbursements(user_id,provider,id,updated_at,'allocate',jsonb_set(:'portion','{lines,0,amount}','"301"')),
  'No new archived offsets') from transactions where provider_transaction_id='receipt';
select is(pg_temp.change(:'custom','restore_category')->>'id',:'custom','Restore same ID');
select pg_temp.purchase('after','OpenAI',-100);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select category_id from transactions where provider_transaction_id='after'),:'custom'::uuid,'Rule resumes after restore');
select is((select category_id from transactions where provider_transaction_id='during'),:'software'::uuid,
  'Restoring a category does not silently reclassify archived-period imports on sync');
select is(pg_temp.rule(:'override')->>'count','1','Explicit preview can still target a gap in history');
select is(pg_temp.change(:'software','rename_category','Software tools')->>'duplicate','true','Cannot rename to another category');
select is(pg_temp.change(:'software','rename_category','Digital subscriptions')->>'id',:'software','Ordinary default can be renamed');
select private.provision_user(:'owner');
select is((select name from categories where id=:'software'),'Digital subscriptions','Provisioning preserves renamed default');
select * from finish();
rollback;
