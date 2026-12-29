begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select ok(not exists(
  select from pg_class c where relnamespace='public'::regnamespace and relkind='r' and
    (not relrowsecurity or not exists(select from pg_attribute where attrelid=c.oid and attname='user_id' and attnotnull)
    or not exists(select from pg_policy where polrelid=c.oid and polcmd='r')
    or has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
), 'Every financial table enforces ownership and read-only client grants');
select ok(not exists(select from pg_class where relnamespace='public'::regnamespace and relkind='v'
  and not coalesce(reloptions @> array['security_invoker=true'],false)), 'Views use caller RLS');
select ok(not exists(select from pg_proc where pronamespace='public'::regnamespace
  and (has_function_privilege('anon',oid,'execute') or (prosecdef and has_function_privilege('authenticated',oid,'execute')
    and proname not in ('investment_status','get_sync_diagnostics')))), 'Privileged actions cannot be called directly');
select ok(not has_schema_privilege('authenticated','private','usage') and not has_schema_privilege('anon','private','usage'),
  'No client access to staged files or deletion jobs');

do $$
declare
  owner_id uuid:=gen_random_uuid();
  other_id uuid:=gen_random_uuid();
  sid uuid:=gen_random_uuid();
  acct uuid:=gen_random_uuid();
  attempt uuid:=gen_random_uuid();
  item uuid:=gen_random_uuid();
  job uuid;
  doc jsonb;
  req uuid;
  page jsonb;
begin
  insert into auth.users(id) values(owner_id),(other_id);
  insert into auth.sessions(id,user_id,created_at) values(sid,owner_id,now()-interval '11 minutes');
  insert into accounts(id,user_id,provider,provider_account_id,name,type,current_balance_minor) values
    (acct,owner_id,'plaid_sandbox','private-id','Cash','depository',101),
    (gen_random_uuid(),owner_id,'plaid','live','Live','credit',999),
    (gen_random_uuid(),other_id,'plaid_sandbox','other','Other','credit',555);
  insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,cashflow_type,note)
    select owner_id,acct,'plaid_sandbox','private-id-'||n,'2021-01-01',-9007199254740993,'expense','original'
      from generate_series(1,5002) n;
  update transactions set removed_at=now() where provider_transaction_id='private-id-1' and user_id=owner_id;
  insert into private.plaid_link_attempts(id,user_id,expires_at,claimed_at) values(attempt,owner_id,now(),now());
  insert into private.plaid_items(id,user_id,link_attempt_id,plaid_item_id,access_token_ciphertext,discovered_at)
    values(item,owner_id,attempt,'test-item','fake-encrypted',now());
  insert into private.plaid_item_accounts values(owner_id,item,acct);

  doc:=finance_export(owner_id,'sandbox','csv');
  job:=(doc->>'id')::uuid;
  assert (doc->>'count')::int=5001, 'CSV excludes removed entries and includes old entries beyond the cache limit';
  assert finance_export(other_id,'sandbox','page',job) is null;
  assert finance_export(owner_id,'production','page',job) is null;
  page:=finance_export(owner_id,'sandbox','page',job);
  assert jsonb_array_length(page)=200;
  assert page->0->'data'->'amount'='"-9007199254740993"'::jsonb;
  assert (finance_export(owner_id,'sandbox','page',job,(page->199->>'ordinal')::bigint)->0->>'ordinal')::bigint >
    (page->199->>'ordinal')::bigint;
  update transactions set note='changed' where user_id=owner_id;
  assert finance_export(owner_id,'sandbox','page',job)->0->'data'->>'note'='original';
  assert finance_export(owner_id,'sandbox','release',job)='true'::jsonb;
  assert not exists(select from private.export_rows where export_id=job);
  job:=(finance_export(owner_id,'sandbox','json')->>'id')::uuid;
  assert (select count(*) from private.export_rows where export_id=job and dataset='transactions')=5002;
  assert (select count(*) from private.export_rows where export_id=job and dataset='accounts')=1;
  assert not exists(select from private.export_rows where export_id=job and
    (data::text like '%private-id%' or data::text like '%fake-encrypted%' or data::text like '%test-item%'));

  insert into transactions(user_id,account_id,provider,provider_transaction_id,transaction_date,amount_minor,
    cashflow_type,cashflow_source,payment_channel)
    values(owner_id,acct,'plaid_sandbox','receipt','2021-01-01',9007199254740993,'adjustment','zelle_review','zelle');
  assert (select edit_reimbursements(owner_id,provider,id,updated_at,'allocate',
    '{"currency":"USD","lines":[{"kind":"income","amount":"9007199254740993"}]}')
    from transactions where provider_transaction_id='receipt');
  assert (select income_minor=9007199254740993 from monthly_summaries where user_id=owner_id and month='2021-01-01');
  assert finance_delete(owner_id,'sandbox',sid,'preview')->>'state'='reauth';
  update auth.sessions set created_at=now() where id=sid;
  assert finance_delete(other_id,'sandbox',sid,'preview')->>'state'='reauth';
  assert finance_delete(owner_id,'production',sid,'preview') is null;
  req:=(finance_delete(owner_id,'sandbox',sid,'preview')->>'request')::uuid;
  assert finance_delete(owner_id,'sandbox',sid,'confirm',gen_random_uuid()) is null;
  insert into private.sync_runs(user_id,item_id,reason,lease_until,status)
    values(owner_id,item,'initial',now()+interval '1 minute','queued');
  assert finance_delete(owner_id,'sandbox',sid,'confirm',req)->>'state'='busy';
  update private.sync_runs set lease_until=now()-interval '1 second' where item_id=item;
  doc:=finance_delete(owner_id,'sandbox',sid,'confirm',req);
  assert doc->>'state'='remove' and doc->>'id'=item::text;
  assert finance_delete(owner_id,'sandbox',sid,'confirm',req)->>'state'='review';
  assert not private.can_edit_finance(owner_id,'plaid_sandbox') and private.can_edit_finance(owner_id,'plaid');
  begin
    insert into private.plaid_link_attempts(user_id,expires_at) values(owner_id,now());
    raise exception 'Link reservation bypassed deletion';
  exception when raise_exception then
    if sqlerrm <> 'Connection unavailable' then raise; end if;
  end;
  assert not (select edit_reimbursements(owner_id,provider,id,updated_at,'allocate','{"currency":"USD","lines":[]}')
    from transactions where provider_transaction_id='receipt');
  assert not edit_budget(owner_id,'plaid_sandbox','2026-12-01','USD',null,'save','[]');
  perform public.queue_plaid_webhook('test-item','sandbox');
  perform private.reconcile_items();
  assert (select sync_requested is null and discovered_at is null from private.plaid_items where id=item);
  assert finance_delete(owner_id,'sandbox',sid,'ack',req,gen_random_uuid())='false'::jsonb;
  assert finance_delete(owner_id,'sandbox',sid,'ack',req,item)='true'::jsonb;
  doc:=finance_delete(owner_id,'sandbox',sid,'preview');
  assert (doc->>'resuming')::boolean;
  assert finance_delete(owner_id,'sandbox',sid,'confirm',req) is null;
  req:=(doc->>'request')::uuid;
  assert finance_delete(owner_id,'sandbox',sid,'confirm',req)->>'state'='deleted';
  assert finance_delete(owner_id,'sandbox',sid,'confirm',req) is null;
  assert not exists(select from private.plaid_items where id=item);
  assert not exists(select from private.export_rows where export_id=job);
  assert not exists(select from reimbursement_allocations where user_id=owner_id);
  assert not exists(select from transactions where user_id=owner_id);
  assert not exists(select from monthly_summaries where user_id=owner_id);
  assert not exists(select from balance_snapshots where account_id=acct);
  assert (select count(*) from accounts where user_id in(owner_id,other_id))=2;
  assert exists(select from profiles where user_id=owner_id) and exists(select from categories where user_id=owner_id);
end;
$$;
select pass('Synthetic export snapshot, owner and mode isolation, fresh sessions, leases, checkpoints and purge');
select * from finish();
rollback;
