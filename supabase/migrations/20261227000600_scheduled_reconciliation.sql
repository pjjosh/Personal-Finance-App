-- Webhooks remain primary. Fill only empty slots, using the worker's environment.
alter table private.plaid_items drop constraint plaid_items_sync_requested_check,
  add constraint plaid_items_sync_requested_check check
    (sync_requested in ('initial','webhook','manual','retry','reconcile'));

create function private.reconcile_items() returns void
language plpgsql set search_path='' as $$
declare
  item private.plaid_items%rowtype;
  cutoff timestamptz := now() - interval '24 hours';
begin
  for item in
    select i.* from private.plaid_items i
    join private.transaction_worker w on w.environment=i.environment
    where i.discovered_at is not null and i.attention is distinct from 'login_required'
      and exists (select from private.plaid_item_accounts m join public.accounts a
        on a.id=m.account_id and a.user_id=m.user_id
        where m.item_id=i.id and a.is_active and a.provider=i.provider)
    order by i.id for update of i skip locked
  loop
    -- Dispatch and completion lock the same Item. Leave expired leases to
    -- the dispatchers, which record failure and establish the retry delay.
    if exists (select from private.sync_runs r where r.item_id=item.id and r.finished_at is null)
      then continue; end if;
    if item.product='transactions' then
      update private.plaid_items set sync_requested='reconcile',sync_after=now()
        where id=item.id and sync_requested is null and sync_after<=now()
          and (last_transactions_sync_at is null or last_transactions_sync_at<=cutoff);
    else
      update private.investment_queue set requested='reconcile',due=now()
        where item_id=item.id and requested is null and due<=now()
          and (last_success is null or last_success<=cutoff);
    end if;
  end loop;
end;
$$;
revoke all on function private.reconcile_items() from public,anon,authenticated,service_role;
select cron.schedule('reconcile-items','17 * * * *','select private.reconcile_items()');
