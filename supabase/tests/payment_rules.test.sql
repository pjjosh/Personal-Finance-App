begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner, gen_random_uuid() as stranger, gen_random_uuid() as bank,
  gen_random_uuid() as wallet,gen_random_uuid() as checking,gen_random_uuid() as second,
  gen_random_uuid() as cash,date_trunc('month',current_date)::date as m \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
update profiles set timezone=current_setting('TimeZone') where user_id=:'owner';
select set_config('request.jwt.claim.sub',:'owner',true);
insert into institutions(id,user_id,provider,provider_institution_id,name)
values(:'bank',:'owner','plaid','ins_56','Bank'),(:'wallet',:'owner','plaid','ins_132083','Wallet');
insert into accounts(id,user_id,institution_id,provider,provider_account_id,name,type)
values(:'checking',:'owner',:'bank','plaid','one','Checking','depository'),
 (:'second',:'owner',:'bank','plaid','two','Second','depository'),
 (:'cash',:'owner',:'wallet','plaid','v','Wallet','depository');
select id as housing from categories where user_id=:'owner' and category_key='housing' \gset
select id as dining from categories where user_id=:'owner' and category_key='dining' \gset
select id as foreign_category from categories where user_id=:'stranger' and category_key='housing' \gset
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
  amount_minor,description_raw,provider_category_primary,cashflow_type,cashflow_source)
select :'owner',:'checking','plaid','rent-'||i,:'m'::date-make_interval(months=>i),-260000,
  'Zelle payment to Example Property','TRANSFER_OUT','adjustment','unclassified' from generate_series(0,2) i;
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
  amount_minor,description_raw,currency_code,pending,cashflow_type,cashflow_source)
select :'owner',case k when 'account' then :'second'::uuid when 'wallet' then :'cash'::uuid
 when 'receipt' then :'cash'::uuid else :'checking'::uuid end,'plaid',k,:'m',n,d,
 case k when 'foreign' then 'EUR' else 'USD' end,k='pending',
 case k when 'manual' then 'transfer' else 'adjustment' end,case k when 'manual' then 'manual' else 'unclassified' end
from (values ('other',-260000,'Zelle payment to Other Example'),
 ('wallet',-260000,'Example Property'),('receipt',3000,'Example Property'),
 ('account',-260000,'Zelle payment to Example Property'),('foreign',-260000,'Zelle payment to Example Property'),
 ('pending',-260000,'Zelle payment to Example Property'),('different',-100,'Zelle payment to Example Property'),
 ('manual',-260000,'Zelle payment to Example Property'),('incoming',260000,'Zelle payment from Example Property'),
 ('reversal',-260000,'Zelle payment to Example Property payment reversal'),
 ('conflict',-260000,'Zelle payment from Example Property'),
 ('ordinary',-260000,'Example Property'),('transfer',-260000,'Internal transfer Example Property')) x(k,n,d);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select jsonb_build_object('category',:'housing','kind','description_contains','term',' Example  PROPERTY ',
  'priority',10,'active',true,'flow','expense','channel','zelle','direction','outgoing',
  'account',:'checking','amount','260000','currency','USD','history',true) as rent \gset

create function pg_temp.act(d jsonb, action text default 'preview_rule',rid uuid default null)
returns jsonb language sql as $$
  select manage_payment_rule(auth.uid(),'plaid',rid,(select updated_at from category_rules where id=rid),action,d)
$$;
create function pg_temp.confirm(d jsonb,rid uuid default null) returns boolean language plpgsql as $$
declare report jsonb;
begin
  report:=pg_temp.act(d,'preview_rule',rid);
  return pg_temp.act(d||jsonb_build_object('stamp',report->>'stamp'),'save_rule',rid)->>'saved'='true';
end;
$$;
select ok(not has_function_privilege('authenticated','public.manage_payment_rule(uuid,text,uuid,timestamptz,text,jsonb)','execute')
 and not has_function_privilege('anon','public.manage_payment_rule(uuid,text,uuid,timestamptz,text,jsonb)','execute')
 and has_function_privilege('service_role','public.manage_payment_rule(uuid,text,uuid,timestamptz,text,jsonb)','execute'),
 'Only service can preview or mutate rules');
select is(pg_temp.act(:'rent'::jsonb||jsonb_build_object('term',x)),null::jsonb,'No weak match '||x)
 from unnest(array['','2600','Zelle','Zelle payment to','venmo','Zelle 2600']) x;
select is(pg_temp.act(:'rent'::jsonb||jsonb_build_object('category',:'foreign_category')),null::jsonb,'Foreign category rejected');
select is(pg_temp.act(:'rent'::jsonb||'{"direction":"incoming"}'),null::jsonb,'Expense must be outgoing');
select is(pg_temp.act(:'rent'::jsonb||'{"amount":260000}'),null::jsonb,'Amounts must be exact strings');
select is(pg_temp.act(:'rent'::jsonb||'{"currency":null}'),null::jsonb,'Currency required');
select is(pg_temp.act(:'rent','save_rule'),null::jsonb,'Historical write needs preview');
select pg_temp.act(:'rent') as preview \gset
select is(:'preview'::jsonb->>'count','3','Only three eligible rent debits match');
select is(:'preview'::jsonb->'examples'->0->>'afterFlow','expense','Preview treatment');
select is(:'preview'::jsonb->'examples'->0->>'afterCategory','Housing','Preview category');
select is((select count(*) from category_rules),0::bigint,'Preview is read-only');
select is(get_budget_month('plaid')->>'posted','0','Preview leaves spending unchanged');
update transactions set note='keep' where provider_transaction_id='rent-0';
select is(pg_temp.act(:'rent'::jsonb||jsonb_build_object('stamp',:'preview'::jsonb->>'stamp'),'save_rule'),
 null::jsonb,'Changed movement invalidates preview');
select ok(pg_temp.confirm(:'rent'),'Confirm new rule after new preview');
select id as rid,updated_at as version from category_rules where payment_channel='zelle' \gset
select is((select count(*) from transactions where cashflow_source='rule' and cashflow_type='expense' and category_id=:'housing'),
 3::bigint,'Outgoing Housing rule never classifies other activity');
select is((select count(*) from transactions where payment_channel='zelle' and cashflow_source='manual' and cashflow_type='transfer'),
 1::bigint,'Manual transfer preserved');
select is(get_budget_month('plaid')->>'posted','260000','Monthly spending restored');
select is((select x->>'posted' from jsonb_array_elements(get_budget_month('plaid')->'categories') x where x->>'key'='housing'),
 '260000','Housing shows the rent');
select is(get_insights('plaid',3)->'months'->2->'totals'->>'posted','260000','Insights includes rent');
select is((select count(*) from recurring_streams where flow='expense' and occurrence_count=3 and status='candidate'),
  1::bigint,'Monthly rent recurring candidate recomputed');
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select count(*) from transactions where cashflow_source='rule'),3::bigint,'Replay keeps rule assignments');
select is((select note from transactions where provider_transaction_id='rent-0'),'keep','Owner note retained');
select is((select count(*) from reimbursement_allocations),0::bigint,'Rules never allocate reimbursements');
select is(manage_payment_rule(:'stranger','plaid',:'rid',:'version','preview_rule',:'rent'),null::jsonb,'No cross-owner preview');
select is(manage_payment_rule(:'owner','plaid_sandbox',:'rid',:'version','preview_rule',:'rent'),null::jsonb,'No cross-environment preview');

-- Independent winners and explicit overrides survive a provider replay.
select ok(pg_temp.confirm(:'rent'::jsonb||jsonb_build_object('priority',1,'category',:'dining','flow',null)),
  'Higher priority category-only rule');
select ok((select category_id=:'dining' and category_rule_id<>cashflow_rule_id and cashflow_rule_id=:'rid'
  from transactions where provider_transaction_id='rent-0'),'Category and treatment resolve separately');
select id as override_id from category_rules where priority=1 \gset
select pg_temp.act('{"remove":true}','preview_rule',:'override_id') as removal \gset
select is(:'removal'::jsonb->>'count','3','Preview removal restores underlying rule');
select is(pg_temp.act('{}','delete_rule',:'override_id'),null::jsonb,'Cannot remove without preview');
select is(pg_temp.act(jsonb_build_object('stamp',:'removal'::jsonb->>'stamp'),'delete_rule',:'override_id')->>'saved','true','Confirmed removal');
select ok((select category_id=:'housing' and cashflow_rule_id=:'rid' from transactions where provider_transaction_id='rent-0'),
  'Restores prior category and flow');
select ok(pg_temp.confirm(:'rent'::jsonb||'{"active":false}',:'rid'),'Disable after reviewing scope');
select is(get_budget_month('plaid')->>'posted','0','Disable returns unsettled payments to review');
select is((select count(*) from recurring_streams where occurrence_count>0),0::bigint,'Schedule evidence removed on disable');
select is(manage_payment_rule(:'owner','plaid',:'rid',:'version','preview_rule',:'rent'),null::jsonb,'Stale rule version rejected');
select ok(pg_temp.confirm(:'rent',:'rid'),'Restore rule');
select ok(edit_connected_transaction(user_id,provider,id,updated_at,'edit',jsonb_build_object('flow','auto','category',:'dining','note','mine')),
  'Manual category allowed') from transactions where provider_transaction_id='rent-1';
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select ok((select category_id=:'dining' and category_source='manual' and cashflow_source='rule' and note='mine'
  from transactions where provider_transaction_id='rent-1'),'Manual category coexists with rule flow');

-- A replay of older data is not new activity.
select :'rent'::jsonb||'{"channel":"venmo","account":null,"history":false}' as wallet_rule \gset
select is(pg_temp.act(:'wallet_rule','save_rule')->>'saved','true','Future-only rule saves without changing history');
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
  amount_minor,description_raw,cashflow_type,cashflow_source,created_at)
values (:'owner',:'cash','plaid','new-wallet',:'m',-260000,'Example Property','adjustment','unclassified',clock_timestamp());
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select cashflow_source from transactions where provider_transaction_id='wallet'),'wallet_review','Old receipt excluded even on replay');
select ok((select cashflow_type='expense' and category_id=:'housing' from transactions where provider_transaction_id='new-wallet'),
  'New Venmo debit matched even with older posting date');
select ok(pg_temp.confirm(:'rent'::jsonb||'{"channel":"other","category":null,"account":null}'),'Ordinary flow-only rule');
select is((select cashflow_source from transactions where provider_transaction_id='ordinary'),'rule','Other bank transaction eligible');
select is((select cashflow_type from transactions where provider_transaction_id='transfer'),'transfer','Internal transfer protected');
select ok(pg_temp.confirm(:'rent'::jsonb||'{"channel":"venmo","direction":"incoming","account":null,"amount":null,"currency":null,"flow":null}'),
 'Category-only incoming payment rule');
select ok(exists(select from reimbursable_receipts where id=(select id from transactions where provider_transaction_id='receipt')),
 'Incoming category-only receipt remains eligible');
select ok(edit_reimbursements(r.user_id,r.provider,r.id,r.updated_at,'allocate',jsonb_build_object('currency','USD',
  'lines',jsonb_build_array(jsonb_build_object('kind','linked_expense','expense',e.id,'version',e.updated_at,'amount','2000')))),
  'Owner explicitly confirms partial allocation')
  from transactions r,transactions e where r.provider_transaction_id='receipt' and e.provider_transaction_id='new-wallet';
select ok(pg_temp.confirm(:'rent'::jsonb||'{"channel":"venmo","direction":"incoming","account":null,"amount":null,"currency":null,"flow":"income"}'),
  'Explicit incoming income rule');
select ok(pg_temp.confirm(:'rent'::jsonb||jsonb_build_object('channel','venmo','account',null,'category',:'dining','priority',1,'flow','transfer')),
  'Different rule for wallet payments');
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select ok((select flow='adjustment' and offset_minor='2000' and unresolved_minor='1000' and review from connected_ledger
  where id=(select id from transactions where provider_transaction_id='receipt')),'Partial allocation resists incoming income rule');
select ok((select category_id=:'housing' and flow='expense' and recovered_minor='2000' from connected_ledger
  where id=(select id from transactions where provider_transaction_id='new-wallet')),'Linked expense protected on replay');
select ok(edit_connected_transaction(user_id,provider,id,updated_at,'edit','{"flow":"auto","note":"unchanged split"}'),
  'A note edit does not reset rule evidence') from transactions where provider_transaction_id='new-wallet';
select is((select count(*) from reimbursement_allocations where status='confirmed'),1::bigint,'Exactly the owner decision remains');
select ok((select category_id=:'housing' and cashflow_type='expense' and note='unchanged split'
  from transactions where provider_transaction_id='new-wallet'),'Note edit preserves allocated rule expense');

insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
 amount_minor,description_raw,cashflow_type,cashflow_source,created_at)
values (:'owner',:'checking','plaid','bank-leg',:'m',260000,'VENMO','adjustment','unclassified',clock_timestamp()),
 (:'owner',:'cash','plaid','salary',:'m',2100,'Example Property','adjustment','unclassified',clock_timestamp());
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select cashflow_type from transactions where provider_transaction_id='salary'),'income','Explicit owner income scope matches a new credit');
select ok(exists(select from transfer_candidates c join transactions t on c.outgoing_id=t.id
 where provider_transaction_id='new-wallet'),'A later competing funding leg still triggers transfer review');
select is((select status from reimbursement_allocations),'needs_review','Transfer evidence suspends the offset');
select is((select cashflow_source from transactions where provider_transaction_id='wallet'),'wallet_review','Pending pair blocks new flow rule');
select is((select count(*) from reimbursement_allocations),1::bigint,'No inferred allocation on sync');
select finance_export(:'owner','production','json');
select ok(exists(select from private.export_rows where dataset='category_rules' and data->>'id'=:'rid'
  and data->>'payment_channel'='zelle' and data->>'amount_minor'='260000' and data->>'assign_flow'='expense'),
 'Export includes exact rule scope and treatment');
select * from finish();
rollback;
