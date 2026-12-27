create index sync_runs_latest_stream on private.sync_runs(item_id,stream,started_at desc);

-- Project only owner-visible account IDs and explicitly safe operational fields.
create function public.get_sync_diagnostics(p_provider text)
returns table(institution_id uuid,institution text,account_ids uuid[],stream text,health text,
  attention text,last_success timestamptz,last_webhook timestamptz,last_attempt timestamptz,
  last_finished timestamptz,state text,next_attempt timestamptz,error_code text,
  pages integer,added integer,modified integer,removed integer)
language sql stable security definer set search_path='' as $$
  with visible as (
    select i.id,b.id bank,b.name,array_agg(a.id order by a.id) accounts
    from private.plaid_items i
    join private.plaid_item_accounts m on m.item_id=i.id and m.user_id=i.user_id
    join public.accounts a on a.id=m.account_id and a.user_id=i.user_id and a.provider=i.provider
    join public.institutions b on b.id=a.institution_id and b.user_id=i.user_id and b.provider=i.provider
    where i.user_id=(select auth.uid()) and i.provider=p_provider and i.discovered_at is not null
      and a.is_active and not a.is_hidden
    group by i.id,b.id,b.name
  ), streams as (
    select v.*,i.attention,i.last_webhook_at,
      coalesce(q.stream,'transactions') kind,
      case when i.product='transactions' then i.last_transactions_sync_at else q.last_success end success,
      case when i.product='transactions' then i.last_error_code else q.last_error end failure,
      case when i.sync_requested is not null then i.sync_after when q.requested is not null then q.due end due
    from visible v join private.plaid_items i on i.id=v.id
    left join private.investment_queue q on q.item_id=i.id and i.product='investments'
    where i.product='transactions' or q.stream is not null
  )
  select s.bank,s.name,s.accounts,s.kind,
    case when s.attention is not null then 'needs_attention'
      when r.status in ('running','queued') or s.failure='not_ready' then 'syncing'
      when s.failure is not null then 'error'
      when s.due is not null then 'syncing'
      when s.success is null or s.success<now()-interval '5 days' then 'stale'
      else 'healthy' end,
    s.attention,s.success,s.last_webhook_at,r.started_at,r.finished_at,
    case when s.attention='login_required' then 'paused'
      when r.status in ('queued','running') then r.status
      when s.due>now() then 'scheduled' when s.due is not null then 'queued' else 'idle' end,
    case when s.attention is distinct from 'login_required' then s.due end,
    case when s.failure in ('login_required','invalid_data','provider_error','pagination_error',
      'token_unavailable','write_failed','webhook_registration_failed','not_ready','lease_expired') then s.failure
      when s.failure is not null then 'sync_failed' end,
    r.pages,r.added,r.modified,r.removed
  from streams s left join lateral (
    select t.status,t.started_at,t.finished_at,t.pages,t.added,t.modified,t.removed
    from private.sync_runs t where t.item_id=s.id and t.stream=s.kind and t.user_id=(select auth.uid())
    order by t.started_at desc,t.finished_at desc nulls first limit 1
  ) r on true order by s.name,s.bank,s.kind;
$$;
revoke all on function public.get_sync_diagnostics(text) from public,anon,authenticated,service_role;
grant execute on function public.get_sync_diagnostics(text) to authenticated;

-- One MVCC snapshot prevents pending/posted duplicates across page boundaries.
-- The phone pages this bounded projection locally. Full history stays online.
create function public.get_recent_activity(p_provider text)
returns jsonb language sql stable security invoker set search_path='' as $$
  with scope as (
    select timezone,(now() at time zone timezone)::date as today
    from public.profiles where user_id=(select auth.uid()) and p_provider in ('plaid','plaid_sandbox')
  )
  select jsonb_build_object('timezone',s.timezone,'today',s.today,'rows',
    coalesce((select jsonb_agg(to_jsonb(e)-'user_id'-'provider' order by e.date desc,e.id desc)
      from (select l.* from public.connected_ledger l
        where l.provider=p_provider and l.user_id=(select auth.uid())
          and l.date between s.today-89 and s.today
        order by l.date desc,l.id desc limit 5001) e),'[]'::jsonb))
  from scope s
$$;
revoke all on function public.get_recent_activity(text) from public,anon,authenticated,service_role;
grant execute on function public.get_recent_activity(text) to authenticated;
