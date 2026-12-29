begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select is(private.payment_channel('ins_56','  zElLe  Payment   From Example ',35),'zelle','Incoming Chase format');
select is(private.payment_channel('ins_56','Zelle payment to Example',-35),'zelle','Outgoing Chase format');
select is(private.payment_channel('ins_56','Zelle payment from Example',-1),'zelle_conflict','Wrong direction');
select is(private.payment_channel('ins_56','Zelle payment to Example',0),'zelle_conflict','Zero is ambiguous');
select is(private.payment_channel('ins_56','Order via Zelle payment to Example',-1),null,'No incidental match');
select is(private.payment_channel('ins_56','Zelle payment from',1),null,'No incomplete label');
select is(private.payment_channel('other','Zelle payment to Example',-1),null,'No unverified institution');
select is(private.payment_channel('ins_132083','Zelle payment from Example',1),'venmo','Wallet identity wins');

select gen_random_uuid() as owner,gen_random_uuid() as bank,gen_random_uuid() as acct \gset
insert into auth.users(id) values(:'owner');
insert into institutions(id,user_id,provider,provider_institution_id,name) values(:'bank',:'owner','plaid','ins_56','Chase');
insert into accounts(id,user_id,institution_id,provider,provider_account_id,name,type)
values(:'acct',:'owner',:'bank','plaid','acct','Checking','depository');
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,
 description_raw,merchant_name_override,provider_category_primary,cashflow_type,cashflow_source,note)
select :'owner',:'acct','plaid',k,current_date,n,d,'Zelle payment to Example',family,flow,source,'keep'
from (values ('incoming',4000,'Zelle payment from Friend','INCOME','income','provider'),
 ('outgoing',-4000,'Zelle payment to Friend','GENERAL_SERVICES','expense','provider'),
 ('conflict',4000,'Zelle payment to Friend','INCOME','income','provider'),
 ('ordinary',-4000,'Store','GENERAL_SERVICES','expense','provider'),
 ('owner',-3500,'Zelle payment to Friend',null,'transfer','manual')) x(k,n,d,family,flow,source);
select is((select processed from private.backfill_payment_channels(:'owner','plaid')),4,'Independent of any wallet');
select is((select processed from private.backfill_payment_channels(:'owner','plaid')),0,'Idempotent backfill');
select is((select count(*) from connected_ledger where flow='adjustment' and review),3::bigint,'Uncertain activities stay reviewable');
select is((select count(*) from budget_entries),1::bigint,'No inferred income or spending from channel');
select ok((select cashflow_type='transfer' and note='keep' and payment_channel='zelle' from transactions
  where provider_transaction_id='owner'),'Manual decision and note survive');
select ok((select payment_channel is null from transactions where provider_transaction_id='ordinary'),'No owner-text detection');
select ok(edit_connected_transaction(user_id,provider,id,updated_at,'edit','{"flow":"expense","note":"shared"}'),
  'Owner can confirm shared spending') from transactions where provider_transaction_id='outgoing';
select ok(edit_connected_transaction(user_id,provider,id,updated_at,'edit','{"flow":"income"}'),
  'Owner can confirm genuine income') from transactions where provider_transaction_id='incoming';
select private.refresh_ledger(:'owner','plaid',array(select id from transactions));
select is((select count(*) from budget_entries),3::bigint,'Replay keeps both owner decisions');
select is((select count(*) from private.plaid_items),0::bigint,'No Zelle Item');
select * from finish();
rollback;
