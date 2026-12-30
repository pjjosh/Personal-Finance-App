begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select gen_random_uuid() as owner_id, 'https://testproject.supabase.co/functions/v1/sync-transactions' as worker,
  floor(extract(epoch from now()))::bigint+600 as expiry,
  '[{"provider_account_id":"v","name":"Personal","type":"depository","currency_code":"USD"}]' as wallet \gset
insert into auth.users(id) values(:'owner_id');
update private.transaction_worker set environment='production',worker_url=:'worker';
select ok(not has_function_privilege('authenticated','public.reserve_venmo_link(uuid,text,text,bigint)','execute')
  and not has_function_privilege('anon','public.reserve_venmo_link(uuid,text,text,bigint)','execute'),'Server reservation only');
select is(reserve_venmo_link(:'owner_id','production',:'worker',:expiry),null::jsonb,'Requires existing Chase discovery');
select create_plaid_link_attempt(:'owner_id',now()+interval '1 hour','production') as chase \gset
select claim_plaid_link_attempt(:'owner_id',:'chase',true,'production');
select save_plaid_link_item(:'owner_id',:'chase','bank','v1.bank','production');
select finish_plaid_account_discovery(:'owner_id',:'chase','ins_56','Chase',
 '[{"provider_account_id":"b","name":"Checking","type":"depository"}]','production');
update private.plaid_items set transactions_cursor='keep',sync_requested=null where plaid_item_id='bank';
select is(reserve_venmo_link(:'owner_id','sandbox',:'worker',:expiry),null::jsonb,'Production only');
select is(reserve_venmo_link(:'owner_id','production','other',:expiry),null::jsonb,'Worker must match');
select is(reserve_venmo_link(:'owner_id','production',:'worker',:expiry-700),null::jsonb,'Expired window');
select is(reserve_venmo_link(:'owner_id','production',:'worker',:expiry+400),null::jsonb,'Overlong window');
select is(reserve_live_investment_link(:'owner_id','production',:'worker','ins_132083'),null::jsonb,'No investment bypass');
create function pg_temp.claim_link(attempt uuid) returns jsonb language plpgsql as $$
begin
  perform publish_hosted_link(attempt,repeat(attempt::text,2)::char(64),'v1.test',now()+interval '15 minutes');
  perform private.dispatch_hosted_links();
  return (select claim_hosted_job('production',ticket) from private.hosted_links where attempt_id=attempt);
end;
$$;
select pg_temp.claim_link((reserve_venmo_link(:'owner_id','production',:'worker',:expiry)->>'id')::uuid) as wrong \gset
select ok(not begin_hosted_exchange((:'wrong'::jsonb->>'lease')::uuid,'ins_56'),'Wrong institution blocked');
select is(reserve_venmo_link(:'owner_id','production',:'worker',:expiry),null::jsonb,'Failed attempt consumes its window');
select reserve_venmo_link(:'owner_id','production',:'worker',:expiry+1)->>'id' as attempt \gset
select pg_temp.claim_link(:'attempt') as job \gset
select (:'job'::jsonb->>'lease')::uuid as lease \gset
select ok(:'job'::jsonb->>'product'='transactions' and :'job'::jsonb->>'institution'='ins_132083'
  and (:'job'::jsonb->>'window')::bigint=:expiry+1,'Job bound to original authorization');
select is(reserve_venmo_link(:'owner_id','production',:'worker',:expiry+2),null::jsonb,'One concurrent link');
select ok(begin_hosted_exchange(:'lease','ins_132083'),'Venmo exchange');
select ok(not begin_hosted_exchange(:'lease','ins_132083'),'Claim is single-use');
select checkpoint_hosted_item(:'lease','wallet','v1.wallet');
select throws_ok(format($$select finish_plaid_account_discovery(%L,%L,'ins_56','Chase',%L,'production')$$,
  :'owner_id',:'attempt',:'wallet'),'P0001','Expected Venmo wallet accounts','Wrong discovery stopped');
select throws_ok(format($$select finish_hosted_job(%L,'ready','ins_132083','Venmo - Personal',
  '[{"provider_account_id":"v","name":"Card","type":"credit"}]')$$,:'lease'),
  'P0001','Expected Venmo wallet accounts','Card alone cannot establish wallet coverage');
select throws_ok(format($$select finish_hosted_job(%L,'ready','ins_132083','Venmo - Personal',
  '[{"provider_account_id":"b","name":"Collision","type":"depository"}]')$$,:'lease'),
  'P0001','Account belongs to another Item','Account collision blocked');
select finish_hosted_job(:'lease','ready','ins_132083','Venmo - Personal',:'wallet');
select id as item from private.plaid_items where plaid_item_id='wallet' \gset
select ok((select current_balance_minor is null from accounts where provider_account_id='v'),'No invented balance');
select is(reserve_venmo_link(:'owner_id','production',:'worker',:expiry+2),null::jsonb,'No duplicate Item');
select ok((select product='transactions' and sync_requested='initial' from private.plaid_items where id=:'item'),'Initial sync queued');

insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,
  cashflow_type,description_raw,provider_category_primary,cashflow_source,note)
select a.user_id,a.id,'plaid',x.k,'2026-12-21',x.amount,'expense','VENMO','GENERAL_SERVICES',x.source,'kept'
from accounts a cross join (values ('fund',-4000,'provider'),('withdraw',2000,'unclassified'),
  ('fee',-5100,'provider'),('manual',-4000,'manual'),('ambiguous',-700,'unclassified')) x(k,amount,source)
where a.provider_account_id='b';
select private.dispatch_transaction_sync(:'worker','production');
select claim_transaction_sync(dispatch_token,'production') as batch from private.sync_runs where item_id=:'item' \gset
select is(:'batch'::jsonb->>'wallet','true','Only wallet runs inspect optional fields');
select jsonb_agg(jsonb_build_object('provider_transaction_id',k,'provider_account_id','v','operation','added',
  'amount_minor',amount,'currency_code','USD','transaction_date','2026-12-22','pending',k='pending',
  'provider_category_primary','INCOME','has_counterparty',k='receipt')) as changes
from (values ('funded',4000),('external',-4000),('withdrawn',-2000),('fee-net',5000),
  ('receipt',123),('pending',700),('one',700),('two',700),('wallet-only',-900)) x(k,amount) \gset
select complete_transaction_sync((:'batch'::jsonb->>'run_id')::uuid,null,'first',1,:'changes',null,'[]');
select ok((select wallet_fields->>'counterparty_name'='1' and wallet_fields->>'name'='0'
  from private.sync_runs where item_id=:'item'),'Field counts only');
select is((select count(*) from connected_ledger where account='Personal' and flow='adjustment' and review),9::bigint,
  'Missing data, ambiguous payments and provider income all need review');
select is((select count(*) from transfer_candidates),4::bigint,'Funding, withdrawal and both equal candidates only');
select is((select count(*) from budget_entries where account='Personal'),0::bigint,'No premature wallet income or expenses');
select ok((select cashflow_source='manual' and note='kept' from transactions where provider_transaction_id='manual'),
  'Existing manual decision preserved');
select ok(exists(select from budget_entries b join transactions t using(id)
  where t.provider_transaction_id='fund' and b.flow='expense'),'Bank spending stays until confirmation');
select ok(edit_connected_transaction(o.user_id,'plaid',o.id,o.updated_at,'confirm',
  jsonb_build_object('other',i.id,'otherVersion',i.updated_at)),'Owner confirms exact funding')
from transactions o, transactions i where o.provider_transaction_id='fund' and i.provider_transaction_id='funded';
select ok(edit_connected_transaction(user_id,'plaid',id,updated_at,'edit','{"flow":"expense","note":"Dinner"}'),
  'Owner confirms actual expense') from transactions where provider_transaction_id='external';
select is((select count(*) from budget_entries b join transactions t using(id)
  where t.provider_transaction_id in ('fund','funded','external')),1::bigint,'External charge counted exactly once');
select ok(edit_connected_transaction(o.user_id,'plaid',o.id,o.updated_at,'reject',
  jsonb_build_object('other',i.id,'otherVersion',i.updated_at)),'Reject one of the ambiguous candidates')
from transactions o, transactions i where o.provider_transaction_id='ambiguous' and i.provider_transaction_id='one';
select ok(edit_connected_transaction(user_id,'plaid',id,updated_at,'edit','{"flow":"auto","note":"Review after posting"}'),
  'Edit pending receipt') from transactions where provider_transaction_id='pending';
select ok(edit_reimbursements(r.user_id,r.provider,r.id,r.updated_at,'allocate',jsonb_build_object(
  'currency','USD','lines',jsonb_build_array(jsonb_build_object('kind','linked_expense','expense',e.id,
  'version',e.updated_at,'amount','123')))),'Allocate a real sync fixture after transfer reconciliation')
from transactions r,transactions e where r.provider_transaction_id='receipt' and e.provider_transaction_id='external';
select ok(not exists(select from reimbursable_receipts r join transactions t using(id)
  where t.provider_transaction_id in ('funded','pending','two')),'Transfer, pending and competing wallet legs are ineligible');
-- Apply a scoped rule, then deliver the wallet debit via the existing import path.
select jsonb_build_object('category',id,'kind','description_contains','term','example merchant',
  'priority',20,'channel','venmo','direction','outgoing','flow','expense','active',true,'history',true) as draft
from categories where user_id=:'owner_id' and category_key='dining' \gset
select manage_payment_rule(:'owner_id','plaid',null,null,'preview_rule',:'draft')->>'stamp' as stamp \gset
select is(manage_payment_rule(:'owner_id','plaid',null,null,'save_rule',
  :'draft'::jsonb||jsonb_build_object('stamp',:'stamp'))->>'saved','true','Wallet rule saved');
select queue_plaid_webhook('wallet','production');
select queue_plaid_webhook('wallet','production');
select private.dispatch_transaction_sync(:'worker','production');
select claim_transaction_sync(dispatch_token,'production') as replay from private.sync_runs where item_id=:'item' and status='queued' \gset
select complete_transaction_sync((:'replay'::jsonb->>'run_id')::uuid,'first','next',1,:'changes'::jsonb ||
  '[{"operation":"modified","provider_account_id":"v","provider_transaction_id":"wallet-only",
     "transaction_date":"2026-12-22","amount_minor":"-900","currency_code":"USD","pending":false,
     "description_raw":"Example Merchant","provider_category_primary":"TRANSFER_OUT"},
    {"operation":"added","provider_account_id":"v","provider_transaction_id":"posted",
     "pending_transaction_provider_id":"pending","transaction_date":"2026-12-23","amount_minor":"700",
     "currency_code":"USD","pending":false,"provider_category_primary":"INCOME"}]'::jsonb,null,'[]');
select ok(exists(select from transactions t join connected_ledger l using(id)
  where t.provider_transaction_id='posted' and t.note='Review after posting' and l.review and l.flow='adjustment')
  and not exists(select from connected_ledger l join transactions t using(id) where t.provider_transaction_id='pending'),
  'Only posted receipt remains, with note and unresolved purpose');
select ok((select rejected from transfer_candidates c join transactions i on i.id=c.incoming_id
  where i.provider_transaction_id='one'),'Rejected candidate stays rejected after replay');
select is((select count(*) from transactions where cashflow_type='transfer' and cashflow_source='manual'),2::bigint,
  'Replay preserves confirmed pair');
select ok((select cashflow_type='expense' and note='Dinner' from transactions where provider_transaction_id='external'),
  'Replay preserves expense decision');
select is((select offset_minor from connected_ledger l join transactions t using(id)
 where t.provider_transaction_id='receipt'),'123','Duplicate delivery retains exactly one recovery');
select ok((select t.cashflow_type='expense' and t.cashflow_source='rule' and c.category_key='dining'
  from transactions t join categories c on c.id=t.category_id where t.provider_transaction_id='wallet-only'),
  'Provider modification after duplicate webhook applies the persistent rule before cursor commit');
select private.queue_chase_sync(:'owner_id');
select ok((select sync_requested is null from private.plaid_items where id=:'item'),'Chase retry cannot enqueue Venmo');
select ok((select transactions_cursor='keep' and access_token_ciphertext='v1.bank' from private.plaid_items
  where plaid_item_id='bank'),'Chase credential and cursor preserved');
update private.plaid_items set last_transactions_sync_at=now()-interval '25 hours' where id=:'item';
select private.reconcile_items();
select is((select sync_requested from private.plaid_items where id=:'item'),'reconcile','Existing reconciliation covers Venmo');
select pg_temp.claim_link((reserve_hosted_link(:'owner_id','production',:'worker',:'item')->>'id')::uuid) as repair \gset
select ok(:'repair'::jsonb->>'institution'='ins_132083' and :'repair'::jsonb->>'product'='transactions','Repair stays on Venmo');
select finish_hosted_job((:'repair'::jsonb->>'lease')::uuid,'ready','ins_132083','Venmo - Personal',:'wallet');
select ok((select transactions_cursor='next' and access_token_ciphertext='v1.wallet' from private.plaid_items where id=:'item'),
  'Repair retains original wallet credential and cursor');
select * from finish();
rollback;
