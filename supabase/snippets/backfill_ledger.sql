-- Run as an administrator in the intended project's SQL editor after migration.
-- Only the currently configured environment is eligible. No provider requests.
do $$
declare
  scope record;
  batch record;
  after_id uuid;
  total bigint;
begin
  for scope in
    select distinct i.user_id,i.provider from private.plaid_items i
      join private.transaction_worker w on w.environment=i.environment
      where i.discovered_at is not null
  loop
    after_id := null;
    total := 0;
    loop
      select * into strict batch from private.backfill_ledger(scope.user_id,scope.provider,after_id);
      total := total + batch.processed;
      exit when batch.processed<250;
      after_id := batch.next_id;
    end loop;
    raise notice 'Processed % transactions',total;
  end loop;
end;
$$;

select count(*) filter (where t.removed_at is null) as active,
       count(*) filter (where t.removed_at is null and t.category_id is null) as missing_category,
       count(*) filter (where t.removed_at is null and t.cashflow_source='unclassified') as unclassified,
       count(*) filter (where t.removed_at is null and t.is_transfer) as transfer_entries,
       count(*) filter (where t.superseded_by is not null) as superseded
from public.transactions t where exists (
  select 1 from private.plaid_items i join private.transaction_worker w on w.environment=i.environment
    where i.discovered_at is not null and i.user_id=t.user_id and i.provider=t.provider
);
