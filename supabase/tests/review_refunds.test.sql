begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner, gen_random_uuid() as stranger, gen_random_uuid() as bank,
  gen_random_uuid() as wallet,gen_random_uuid() as checking,gen_random_uuid() as cash,
  date_trunc('month',current_date)::date as m \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
update profiles set timezone=current_setting('TimeZone') where user_id=:'owner';
select set_config('request.jwt.claim.sub',:'owner',true);
insert into institutions(id,user_id,provider,provider_institution_id,name)
values(:'bank',:'owner','plaid','ins_56','Bank'),(:'wallet',:'owner','plaid','ins_132083','Wallet');
insert into accounts(id,user_id,institution_id,provider,provider_account_id,name,type)
values(:'checking',:'owner',:'bank','plaid','one','Checking','depository'),
 (:'cash',:'owner',:'wallet','plaid','v','Wallet','depository');
select id as dining from categories where user_id=:'owner' and category_key='dining' \gset
select id as housing from categories where user_id=:'owner' and category_key='housing' \gset
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
 amount_minor,description_raw,cashflow_type,cashflow_source)
select :'owner',case when k like 'v%' then :'cash'::uuid else :'checking'::uuid end,'plaid',k,:'m',n,d,'adjustment','unclassified'
from (values ('z-rent',-260000,'Zelle payment to Example Property'),('v-dinner',-5000,'Dinner with Lee'),
 ('v-missing',-1234,null),('funding',-4200,'VENMO'),('v-funds',4200,'Wallet funding'),('z-in',5000,'Zelle payment from Lee')) x(k,n,d);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));

create function pg_temp.act(k text,a text,d jsonb) returns boolean language sql as $$
 select edit_connected_transaction(user_id,provider,id,updated_at,a,d) from transactions where provider_transaction_id=k
$$;
create function pg_temp.pay(k text,variadic parts jsonb[]) returns boolean language sql as $$
 select edit_reimbursements(user_id,provider,id,updated_at,'allocate',jsonb_build_object('currency','USD','lines',parts))
   from transactions where provider_transaction_id=k
$$;
create function pg_temp.part(k text,n text,kind text default 'merchant_refund') returns jsonb language sql as $$
 select jsonb_build_object('expense',id,'version',updated_at,'amount',n,'kind',kind) from transactions where provider_transaction_id=k
$$;
create temp view movements as select l.*,t.provider_transaction_id ref from connected_ledger l join transactions t using(id);
select jsonb_build_object('category',:'dining') as dinner,jsonb_build_object('category',:'housing') as rent \gset
select ok(pg_temp.act('v-dinner','edit',:'dinner'::jsonb||'{"flow":"auto","note":"keep","merchant":"Friend"}'),'Category-only edit succeeds');
select ok((select review and flow='adjustment' and review_reasons=array['sent'] from movements where ref='v-dinner'),
 'Category-only edit does not assume a peer purchase');
select ok((select review_reasons @> array['check_transfer'] from movements where ref='v-funds'),'Wallet funding needs transfer review');
select ok(not pg_temp.act('v-funds','purchase',:'dinner'),'Cannot turn funding into a purchase');
select ok(not pg_temp.act('funding','edit',:'dinner'::jsonb||'{"flow":"expense"}'),'Cannot bypass transfer match with manual type');
select ok(not pg_temp.act('v-dinner','purchase',jsonb_build_object('category',id)),'Invalid guided category')
 from categories where user_id=:'stranger' and category_key='housing' or user_id=:'owner' and category_key in ('income','uncategorized');
select ok(pg_temp.act('v-dinner','purchase',:'dinner'),'Confirmed Venmo shared purchase');
select ok(pg_temp.act('z-rent','purchase',:'rent'),'Confirmed Zelle rent');
select ok(pg_temp.act('v-missing','purchase',:'dinner'),'Owner can classify a purchase without a merchant');
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select count(*) from movements where ref in ('z-rent','v-dinner','v-missing') and flow='expense' and not review),3::bigint,
  'Both channels leave review after save and replay');
select ok((select category='Dining' and note='keep' and merchant='Friend' from movements where ref='v-dinner'),'Draft metadata preserved');
select is(get_budget_month('plaid',:'m')->>'posted','266234','Guided spending in canonical totals');
select ok(pg_temp.pay('z-in',pg_temp.part('v-dinner','2000','linked_expense')),'Peer repayment for wallet expense');
select ok((select review_reasons=array['remainder'] and unresolved_minor='3000' from movements where ref='z-in'),'Only the residue needs a decision');
select ok(pg_temp.pay('z-in',pg_temp.part('v-dinner','2000','linked_expense'),'{"kind":"adjustment","amount":"3000"}'),'Finish split');
select ok((select not review and offset_minor='2000' from movements where ref='z-in'),'Resolved incoming removed from queue');

insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,
 description_raw,merchant_name_raw,cashflow_type,cashflow_source,provider_category_primary,currency_code,pending)
select :'owner',:'checking','plaid',k,:'m'::date+days,n,d,d,'adjustment','unclassified',
 case when n<0 then 'FOOD_AND_DRINK' end,case when k='foreign' then 'EUR' else 'USD' end,k='pending'
from (values ('cafe',-6000,'Example Cafe',-5),('cafe2',-6000,'Example Cafe',-5),('late',-6000,'Example Cafe',5),
 ('full',6000,'Example Cafe refund',0),('partial',3000,'Example Cafe refund',1),('second',1000,'Example Cafe refund',2),
 ('foreign',1000,'Example Cafe refund',0),('pending',1000,'Example Cafe refund',0),
 ('reversal',1000,'Example Cafe payment reversal',0),('unknown',123,'Refund',0)) v(k,n,d,days);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select id as credit from movements where ref='full' \gset
select get_budget_month('plaid',:'m') as prior \gset
set local role authenticated;
select ok((get_reimbursement_options('plaid',:'credit')->0->>'ambiguous')::boolean,'Equal merchant matches remain ambiguous');
select is(get_reimbursement_options('plaid',:'credit'),get_reimbursement_options('plaid',:'credit'),'Stable ordering');
select is(get_reimbursement_options('plaid_sandbox',:'credit'),'[]'::jsonb,'Environment isolated');
select set_config('request.jwt.claim.sub',:'stranger',true);
select is(get_reimbursement_options('plaid',:'credit'),'[]'::jsonb,'Owner isolated');
select set_config('request.jwt.claim.sub',:'owner',true);
reset role;
select is(get_reimbursement_options('plaid',(select id from movements where ref='unknown')),'[]'::jsonb,'No merchant evidence, no speculative suggestion');
select ok(jsonb_array_length(get_reimbursement_options('plaid',(select id from movements where ref='unknown'),'Cafe'))>0,'Manual search remains available');
select ok(not pg_temp.pay('full',pg_temp.part('late','6000')),'Charge after credit rejected');
select ok(not pg_temp.pay('full',pg_temp.part('cafe','6000','linked_expense')),'No reimbursement payload on a refund');
select ok(not pg_temp.pay('z-in',pg_temp.part('cafe','3000')),'No merchant payload on a peer credit');
select ok(not pg_temp.pay(k,pg_temp.part('cafe','1000')),'Ineligible credit '||k) from unnest(array['foreign','pending','reversal']) k;
select ok(not pg_temp.pay('full',pg_temp.part('cafe','6000')||:'dinner'::jsonb),'Inherited category cannot be overridden');
select ok(not pg_temp.pay('full',pg_temp.part('cafe','6000')||jsonb_build_object('version',now()-interval '1 day')),'Stale expense rejected');
select ok(pg_temp.pay('full',pg_temp.part('cafe','6000')),'Full merchant refund confirmed');
select ok((select not review and linked_refund_minor='6000' from movements where ref='full'),'Full linked refund no longer needs category');
select ok((select refunded_minor='6000' and recovered_minor='6000' from movements where ref='cafe'),'Lifetime refund total on charge');
select ok(not pg_temp.pay('second',pg_temp.part('cafe','1')),'No double recovery');
select ok(not pg_temp.pay('partial',pg_temp.part('v-dinner','3001')),'Credit amount cap');
select ok(pg_temp.pay('partial',pg_temp.part('v-dinner','2500')),'Link part of merchant credit to reimbursed purchase');
select ok((select count(*)=2 and sum(amount::numeric)=3000 from budget_entries where id=(select id from movements where ref='partial')),'Remainder plus linked credit equals exact original');
select ok((select review and linked_refund_minor='2500' from movements where ref='partial'),'Uncategorized remainder stays reviewable');
select ok(not pg_temp.pay('second',pg_temp.part('v-dinner','501')),'Combined refund and reimbursement cap');
select ok(pg_temp.pay('partial',pg_temp.part('v-dinner','3000')),'Edit restores exact remaining cost');
select ok(not pg_temp.pay('z-in',pg_temp.part('v-dinner','2001','linked_expense')),'Repayment respects existing refund');
select ok((select recovered_minor='5000' and refunded_minor='3000' from movements where ref='v-dinner'),'Combined linked recovery');
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is(get_budget_month('plaid',:'m')->>'posted',:'prior'::jsonb->>'posted','No duplicate spending reduction after replay');
select is(get_budget_month('plaid',:'m')->>'refunds',:'prior'::jsonb->>'refunds','Merchant refund breakdown unchanged');
select is(get_budget_month('plaid',:'m')->>'offsets','2000','Only peer offset included');
select ok(pg_temp.act('cafe','edit',:'rent'::jsonb||'{"flow":"auto"}'),'Correct original category across months');
select is((select category from budget_entries where id=:'credit'),'Housing','Refund inherits corrected category');
select is((select posted_spend_minor::text from monthly_category_summaries where month=:'m' and category_id=:'housing'),'254000','Posting month category recalculated');
select ok(pg_temp.act('v-dinner','edit',:'rent'::jsonb||'{"flow":"expense"}'),'Correct shared charge category');
select is((select count(*) from budget_entries where category='Housing' and expense_id=(select id from movements where ref='v-dinner')),2::bigint,
 'Peer and merchant links inherit category together');
select ok(pg_temp.pay('full',variadic '{}'::jsonb[]),'Unlink full credit');
select ok((select linked_refund_minor='0' and jsonb_array_length(undo_refunds)=1 from movements where ref='full'),'Undo stages previous link');
select ok(pg_temp.pay('full',pg_temp.part('cafe','6000')),'Explicit undo revalidates and restores');
update transactions set amount_minor=-4000 where provider_transaction_id='v-dinner';
select ok((select review and recovered_minor='0' and review_reasons @> array['check_links'] from movements where ref='v-dinner'),'Over-recovery correction suspends both decisions');
select is((select sum(amount::numeric) from budget_entries where id=(select id from movements where ref='partial')),3000::numeric,'Suspension restores standalone credit once');
select * from finish();
rollback;
