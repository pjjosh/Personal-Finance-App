begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

-- A larger history than the first import checks page boundaries and restart.
select gen_random_uuid() as owner,gen_random_uuid() as other_owner,gen_random_uuid() as bank,
 gen_random_uuid() as checking,gen_random_uuid() as other_bank,gen_random_uuid() as other_account \gset
insert into auth.users(id) values(:'owner'),(:'other_owner');
insert into institutions(id,user_id,provider,provider_institution_id,name)
values(:'bank',:'owner','plaid','ins_56','Bank'),(:'other_bank',:'other_owner','plaid','ins_56','Other bank');
insert into accounts(id,user_id,institution_id,provider,provider_account_id,name,type)
values(:'checking',:'owner',:'bank','plaid','checking','Checking','depository'),
      (:'other_account',:'other_owner',:'other_bank','plaid','secondary','Other checking','depository');
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
  amount_minor,description_raw,cashflow_type,cashflow_source,note)
select :'owner',:'checking','plaid','history-'||i,current_date-i,1000+i,
  'Zelle payment from Example','adjustment','possible_transfer','retain'
from generate_series(1,251) i;
insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,
  amount_minor,description_raw,cashflow_type,cashflow_source,note)
values(:'owner',:'checking','plaid','same-amount',current_date,-1001,'Venmo','expense','manual','shared'),
      (:'owner',:'checking','plaid','retired',current_date,501,'Zelle payment from Example','income','manual','retain'),
      (:'other_owner',:'other_account','plaid','other',current_date,1001,'Zelle payment from Example','income','manual','retain');
update transactions set removed_at=now() where provider_transaction_id='retired';
select next_id,processed from private.backfill_payment_channels(:'owner','plaid') \gset
select is(:processed,250,'One pass tags at most 250 candidate IDs');
select is((select count(*) from transactions where payment_channel='zelle'),250::bigint,'Distinct amounts leave the next page untouched');
select ok((select payment_channel is null and cashflow_source='manual' and cashflow_type='expense' and note='shared'
  from transactions where provider_transaction_id='same-amount'),'Same-amount Chase Venmo decision is preserved');
select is((select processed from private.backfill_payment_channels(:'owner','plaid',:'next_id')),1,'Cursor continues after the last selected ID');
select is((select processed from private.backfill_payment_channels(:'owner','plaid')),0,'Restart skips previously tagged rows');
select is((select count(*) from transactions where payment_channel is null and provider_transaction_id in ('retired','other')),
  2::bigint,'Other owners and soft-deleted payments remain unchanged');
select is((select count(*) from connected_ledger where payment_channel='zelle' and review and flow='adjustment' and note='retain'
  and unresolved_minor=amount),251::bigint,'Historical receipts remain unresolved with their owner notes');
select is((select count(*) from budget_entries where user_id=:'owner'),1::bigint,'Only the manual expense contributes to spending');
select is((select count(*) from reimbursement_allocations),0::bigint,'No historical allocations');
select * from finish();
rollback;
