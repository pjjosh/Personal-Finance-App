begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select gen_random_uuid() as owner,gen_random_uuid() as stranger,gen_random_uuid() as bank,gen_random_uuid() as wallet,
 gen_random_uuid() as checking,gen_random_uuid() as cash, date_trunc('month',current_date)::date as m \gset
insert into auth.users(id) values(:'owner'),(:'stranger');
-- Keep calendar fixtures aligned with the profile at a month boundary.
update profiles set timezone=current_setting('TimeZone') where user_id=:'owner';
insert into institutions(id,user_id,provider,provider_institution_id,name)
values(:'bank',:'owner','plaid','ins_56','Bank'),(:'wallet',:'owner','plaid','ins_132083','Wallet');
insert into accounts(id,user_id,institution_id,provider,provider_account_id,name,type)
values(:'checking',:'owner',:'bank','plaid','acct','Checking','depository'),
      (:'cash',:'owner',:'wallet','plaid','cash','Wallet','depository');
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,
 description_raw,provider_category_primary,currency_code,pending,cashflow_type)
select :'owner',case when k='v' then :'cash'::uuid else :'checking'::uuid end,'plaid',k,:'m'::date-age,n,d,
 case when n>0 then 'INCOME' else 'FOOD_AND_DRINK' end,case k when 'eu' then 'EUR' else 'USD' end,k='pending','adjustment'
from (values ('z',4000,'Zelle payment from Example',0),('v',4000,null,0),
 ('dinner',-16000,'Example Dinner',1),('other',-16000,'Other Dinner',1),
 ('late',-4000,'Late',60),('pending',-4000,'Pending',2),('eu',-4000,'Foreign',1),
 ('shared',-5000,'Zelle payment to Example',1)) x(k,n,d,age);
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
create function pg_temp.part(k text,n text) returns jsonb language sql as $$
 select jsonb_build_object('kind','linked_expense','expense',id,'version',updated_at,'amount',n)
 from transactions where provider_transaction_id=k
$$;
create function pg_temp.split(k text,variadic parts jsonb[]) returns boolean language sql as $$
 select edit_reimbursements(user_id,provider,id,updated_at,'allocate',jsonb_build_object('currency','USD','lines',parts))
 from transactions where provider_transaction_id=k
$$;
select id as z,updated_at as old_version from transactions where provider_transaction_id='z' \gset
select id as v from transactions where provider_transaction_id='v' \gset
select id as dinner from transactions where provider_transaction_id='dinner' \gset
select id as category from categories where user_id=:'owner' and category_key='uncategorized' \gset
select ok(not has_function_privilege('authenticated','edit_reimbursements(uuid,text,uuid,timestamptz,text,jsonb)','EXECUTE')
 and not has_table_privilege('authenticated','reimbursement_allocations','INSERT'),'No direct client mutation');
select ok(not edit_reimbursements(:'stranger','plaid',:'z',:'old_version','allocate',
 '{"currency":"USD","lines":[{"kind":"income","amount":"1"}]}'),'Wrong owner denied');
select ok(not edit_reimbursements(:'owner','plaid_sandbox',:'z',:'old_version','allocate',
 '{"currency":"USD","lines":[{"kind":"income","amount":"1"}]}'),'Wrong environment denied');
select ok(not pg_temp.split('z',pg_temp.part('pending','1')),'Pending expense denied');
select ok(not pg_temp.split('z',pg_temp.part('shared','1')),'Unconfirmed shared debit denied');
select ok(not pg_temp.split('z',pg_temp.part('eu','1')),'Cross currency denied');
select ok(not pg_temp.split('z',pg_temp.part('dinner','4001')),'Receipt cap enforced');
select ok(not pg_temp.split('z',pg_temp.part('dinner','1'),pg_temp.part('dinner','1')),'No duplicate charge lines');
select ok(not pg_temp.split('z','{"kind":"income","amount":1}'),'Exact positive strings only');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select is(get_reimbursement_options('plaid',:'z')->0->>'id',:'dinner','Shared wording distinguishes similar charges');
select is(get_reimbursement_options('plaid',:'v')->0->>'ambiguous','true','Missing description leaves tie');
select is(get_reimbursement_options('plaid',:'v'),get_reimbursement_options('plaid',:'v'),'Stable tie order');
select is(jsonb_array_length(get_reimbursement_options('plaid',:'z')),2,'Only posted eligible recent charges');
select is(get_reimbursement_options('plaid',:'z','late')->0->>'merchant','Late','Manual search can find old expense');
select is(get_reimbursement_options('plaid',:'z',null,0,90)->0->>'merchant','Example Dinner','Wording and proximity can beat old exact match');
select is(get_reimbursement_options('plaid',:'v',null,0,90)->0->>'merchant','Late','Configurable date window');
select is(get_reimbursement_options('plaid',:'z','%'),'[]'::jsonb,'Literal search');
select is((select count(*) from reimbursement_allocations),0::bigint,'Suggestions never allocate');
reset role;
select ok(edit_reimbursements(:'owner','plaid',:'z',:'old_version','reject_reimbursement',pg_temp.part('dinner','1')),'Reject suggestion');
select private.refresh_ledger(:'owner','plaid',array[:'z'::uuid]);
select is(jsonb_array_length(get_reimbursement_options('plaid',:'z')),1,'Rejection survives replay');
select is(jsonb_array_length(get_reimbursement_options('plaid',:'z','Dinner')),2,'Manual choice remains available');
select pg_temp.part('dinner','1') as stale \gset
select ok(pg_temp.split('z',pg_temp.part('dinner','2500'),pg_temp.part('other','700')),'One receipt covers two expenses');
select ok(not pg_temp.split('v',:'stale'),'Concurrent edit with old expense version denied');
select ok(not edit_reimbursements(:'owner','plaid',:'z',:'old_version','allocate','{"currency":"USD","lines":[]}'),'Stale receipt cannot undo');
select ok((select review and unresolved_minor='800' and amount='4000' from connected_ledger where id=:'z'),'Partial remainder stays in review');
select ok(pg_temp.split('v',pg_temp.part('dinner','4000')),'Second channel repays same expense');
select ok(edit_connected_transaction(user_id,provider,id,updated_at,'edit','{"flow":"auto","note":"Keep my split"}'),
 'Note edit permitted') from transactions where id=:'v';
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
set local role authenticated;
select is((select recovered_minor from connected_ledger where id=:'dinner'),'6500','Replay retains both receipts once');
select ok((select not review and offset_minor='4000' from connected_ledger where id=:'v'),'Fully assigned receipt resolved');
select is((select count(*) from budget_entries where id=:'z'),2::bigint,'Two contributions, one real receipt');
select is(get_budget_month('plaid',:'m')->>'posted','-7200','Offsets post in receipt month');
select is(get_budget_month('plaid',:'m')->>'income','0','No automatic income');
select is(get_insights('plaid',3)->>'offsets','7200','Insights agrees');
select is(get_budget_month('plaid',:'m')->>'unresolved','800','Report exposes unmatched residue');
select is(get_budget_month('plaid')->>'offsets','7200','Authenticated Home and Budget report the same recovery');
select is((select x->>'unresolved_minor' from jsonb_array_elements(get_recent_activity('plaid')->'rows') x
  where x->>'id'=:'z'),'800','Recent receipt retains its unassigned amount for offline review');
select is((select jsonb_array_length(x->'portions') from jsonb_array_elements(get_recent_activity('plaid')->'rows') x
  where x->>'id'=:'dinner'),2,'Recent charge retains cross-channel links');
select is(get_budget_month('plaid_sandbox')->>'offsets','0','No recovery crosses into the other environment');
reset role;
select ok(pg_temp.split('z',pg_temp.part('dinner','2500'),
 jsonb_build_object('kind','category_only','category',:'category','amount','700'),
 '{"kind":"income","amount":"799"}','{"kind":"adjustment","amount":"1"}'),'Replace split, explicit residue treatments');
select is(get_budget_month('plaid',:'m')->>'income','799','Only explicit portion earned');
select is(get_budget_month('plaid',:'m')->>'offsets','7200','Unlinked offset counted once');
select is((select count(*) from connected_ledger where id=:'z' and review),0::bigint,'No review for resolved split');
update transactions set category_id=:'category',category_source='manual' where id=:'dinner';
select is((select posted_spend_minor::text from monthly_category_summaries where month=:'m' and category_id=:'category'),'-7200','Linked category change refreshes later month');
select is((select transaction_count::text from monthly_category_summaries where month=:'m' and category_id=:'category'),'2','Receipt counted once per category');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'stranger',true);
select is((select count(*) from reimbursement_allocations),0::bigint,'Allocation RLS');
select is((select count(*) from reimbursement_rejections),0::bigint,'Rejection RLS');
select is(get_reimbursement_options('plaid',:'z',''),'[]'::jsonb,'No search for other owners');
select is(get_insights('plaid',3)->>'offsets','0','No cross-owner offset disclosure in Insights');
select is(get_recent_activity('plaid')->'rows','[]'::jsonb,'No cross-owner receipt details in offline data');
reset role;
select set_config('request.jwt.claim.sub',:'owner',true);
select finance_export(:'owner','production','json');
select is((select count(distinct dataset) from private.export_rows
 where dataset in ('reimbursement_allocations','reimbursement_rejections','payment_review')),3::bigint,'Scoped export includes decisions');
select ok(pg_temp.split('v',pg_temp.part('late','4000')),'Manual link outside window');
select ok(not pg_temp.split('z',pg_temp.part('late','1')),'Combined expense cap enforced');
select ok(pg_temp.split('z',variadic '{}'::jsonb[]),'Revoke and return to review');
select is(get_budget_month('plaid',:'m')->>'income','0','Undo removes income');
update transactions set transaction_date=:'m'::date-1 where id=:'v';
select is(get_budget_month('plaid',:'m')->>'offsets','0','Moved receipt clears old month');
update transactions set amount_minor=-3999 where provider_transaction_id='late';
select ok((select review and offset_minor='0' and portions->0->>'reason'='movement_changed'
 from connected_ledger where id=:'v'),'Changed expense suspends recovery');
select ok(pg_temp.split('v',pg_temp.part('dinner','4000')),'Reassign changed portion');
update accounts set is_hidden=true where id=:'checking';
select is((select offset_minor from connected_ledger where id=:'v'),'0','Hidden charge no longer offsets');
update accounts set is_hidden=false where id=:'checking';
select is((select offset_minor from connected_ledger where id=:'v'),'0','No silent restoration');
select ok(pg_temp.split('v',pg_temp.part('dinner','4000')),'Reconfirm after visibility change');
insert into transfer_candidates(user_id,provider,outgoing_id,incoming_id) values(:'owner','plaid',:'dinner',:'v');
select is((select offset_minor from connected_ledger where id=:'v'),'0','Late funding candidate blocks reimbursement');
select ok(not pg_temp.split('v',pg_temp.part('dinner','1')),'Cannot bypass competing transfer');
update transfer_candidates set rejected=true where incoming_id=:'v';
select ok(pg_temp.split('v',pg_temp.part('dinner','4000')),'Reconfirm after rejection');
update transactions set description_raw='Payment reversal' where id=:'dinner';
select private.refresh_ledger(:'owner','plaid',array[:'dinner'::uuid]);
select is((select offset_minor from connected_ledger where id=:'v'),'0','Reversed charge suspends offset');
select ok(not pg_temp.split('v',pg_temp.part('dinner','1')),'Reversed charge not eligible');
update transactions set description_raw='Example Dinner' where id=:'dinner';
select private.refresh_ledger(:'owner','plaid',array[:'dinner'::uuid]);
select ok(pg_temp.split('v',pg_temp.part('dinner','4000')),'Owner reconfirms restored expense');
update transactions set removed_at=now() where id=:'dinner';
select is((select offset_minor from connected_ledger where id=:'v'),'0','Provider removal suspends offset');
select ok(pg_temp.split('z',pg_temp.part('other','4000')),'Allocate to remaining charge');
update transactions set description_raw='Unknown' where id=:'z';
select private.refresh_ledger(:'owner','plaid',array[:'z'::uuid]);
select ok((select review and flow='adjustment' and offset_minor='0' from connected_ledger where id=:'z'),'Lost channel evidence remains reviewable');
select ok(edit_connected_transaction(user_id,provider,id,updated_at,'edit','{"flow":"expense"}'),
 'Assign outgoing Zelle as shared spending') from transactions where provider_transaction_id='shared';
select ok(pg_temp.split('v',pg_temp.part('shared','3500')),'Venmo repays outgoing Zelle');
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,cashflow_type,
  cashflow_source,description_raw)
select :'owner',:'checking','plaid','history-'||i,:'m'::date-2,-500,'expense','manual','History' from generate_series(1,27) i;
select is(jsonb_array_length(get_reimbursement_options('plaid',:'v','History',1)),2,'Full-history search advances 25 charges');
select is(jsonb_array_length(get_reimbursement_options('plaid',:'v')),5,'Top five suggestions only');
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,cashflow_type,
  cashflow_source,description_raw) values(:'owner',:'checking','plaid','refund',:'m',140,'expense','refund','Refund');
select is(get_budget_month('plaid',:'m')->>'refunds','140','Unrelated refund reported separately');
select is((select offset_minor from connected_ledger where id=:'v'),'3500','No invented refund relationship');
delete from transactions where id in (:'v',:'z');
select is((select count(*) from reimbursement_allocations),0::bigint,'Permanent deletion removes allocations');
select is((select count(*) from reimbursement_rejections),0::bigint,'Permanent deletion removes rejections');
select * from finish();
rollback;
