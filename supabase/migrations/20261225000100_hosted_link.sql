-- The attempt owns the encrypted, short-lived Link token. A reauthentication
-- references an existing Item and never claims another exchange slot.
alter table private.plaid_items add unique(user_id,id,environment),
  add column attention text check (attention in ('login_required','consent_expiring'));

create table private.hosted_links (
  attempt_id uuid primary key,
  user_id uuid not null,
  environment text not null,
  target uuid,
  created_at timestamptz not null default now(),
  state text not null default 'creating' check (state in
    ('creating','waiting','exchanging','discovering','ready','exited','expired','duplicate','wrong_bank','review')),
  digest text unique,
  encrypted_link text,
  session_id text,
  outcome text check (outcome in ('success','exited')),
  institution text,
  next_check timestamptz not null default now(),
  ticket uuid unique,
  lease uuid unique,
  foreign key (user_id,attempt_id,environment)
    references private.plaid_link_attempts(user_id,id,environment) on delete cascade,
  foreign key (user_id,target,environment)
    references private.plaid_items(user_id,id,environment) on delete cascade
);
revoke all on private.hosted_links from public,anon,authenticated,service_role;
create unique index one_open_link on private.hosted_links(user_id,environment)
  where state in ('creating','waiting','exchanging','discovering','review');

create view private.linked_institutions as
  select distinct i.user_id,i.id,i.environment,i.attention,b.provider_institution_id,b.name
  from private.plaid_items i
  join private.plaid_item_accounts m on m.item_id=i.id and m.user_id=i.user_id
  join public.accounts a on a.id=m.account_id and a.user_id=i.user_id
  join public.institutions b on b.id=a.institution_id and b.user_id=i.user_id
  where i.discovered_at is not null;
revoke all on private.linked_institutions from public,anon,authenticated,service_role;

create function public.hosted_status(p_user_id uuid,p_environment text,p_worker_url text)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object(
    'configured',exists(select 1 from private.transaction_worker where environment=p_environment and worker_url=p_worker_url),
    'available',p_environment='sandbox' or (public.production_link_state(p_user_id,p_worker_url)->>'available')::boolean,
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'attention',attention) order by id)
      from private.linked_institutions where user_id=p_user_id and environment=p_environment),'[]'::jsonb),
    'latest',(select jsonb_build_object('id',attempt_id,'state',state,'update',target is not null)
      from private.hosted_links where user_id=p_user_id and environment=p_environment order by created_at desc limit 1)
  );
$$;

create function public.reserve_hosted_link(p_user_id uuid,p_environment text,p_worker_url text,p_target uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item private.plaid_items%rowtype;
  attempt uuid;
begin
  if not exists(select 1 from private.transaction_worker where environment=p_environment and worker_url=p_worker_url)
    then return null; end if;
  if p_target is not null then
    select * into item from private.plaid_items where id=p_target and user_id=p_user_id
      and environment=p_environment and discovered_at is not null;
    if not found then return null; end if;
  elsif p_environment='production' and not (public.production_link_state(p_user_id,p_worker_url)->>'available')::boolean
    then return null;
  end if;
  attempt := public.create_plaid_link_attempt(p_user_id,now()+interval '1 minute',p_environment);
  insert into private.hosted_links(user_id,attempt_id,environment,target)
    values(p_user_id,attempt,p_environment,p_target);
  return jsonb_build_object('id',attempt,'item_id',item.plaid_item_id,'ciphertext',item.access_token_ciphertext);
exception when unique_violation then return null;
end;
$$;

create function public.publish_hosted_link(p_attempt uuid,p_digest text,p_ciphertext text,p_expiration timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  update private.hosted_links set state='waiting',digest=p_digest,encrypted_link=p_ciphertext
    where attempt_id=p_attempt and state='creating' and created_at > now()-interval '1 minute'
    and p_expiration > now() and length(p_digest)=64 and p_ciphertext like 'v1.%';
  if not found then raise exception 'Link unavailable'; end if;
  -- Leave a grace period to recover a session completed just before URL expiry.
  update private.plaid_link_attempts set expires_at=least(p_expiration,now()+interval '15 minutes')+interval '10 minutes'
    where id=p_attempt;
end;
$$;

create function public.hosted_event(p_environment text,p_digest text,p_session_id text,p_status text)
returns void language sql security definer set search_path='' as $$
  update private.hosted_links set session_id=p_session_id,outcome=p_status
    where environment=p_environment and digest=p_digest and state='waiting' and outcome is null;
$$;

-- Cron is also the recovery path if a webhook or a worker response goes missing.
create function private.dispatch_hosted_links()
returns void language plpgsql set search_path='' as $$
declare
  worker private.transaction_worker%rowtype;
  job record;
begin
  update private.hosted_links h set state=case when state='exchanging' or outcome='success'
    then 'review' else 'expired' end, encrypted_link=null, ticket=null, lease=null
    from private.plaid_link_attempts a where a.id=h.attempt_id and h.next_check<=now()
      and ((state in ('creating','waiting') and a.expires_at<=now()) or state='exchanging');
  select * into worker from private.transaction_worker;
  for job in
    update private.hosted_links set ticket=gen_random_uuid(),lease=null,next_check=now()+interval '90 seconds'
    where environment=worker.environment and state in ('waiting','discovering') and next_check<=now()
    returning ticket
  loop
    perform net.http_post(url:=worker.worker_url,body:=jsonb_build_object('kind','link','ticket',job.ticket),
      timeout_milliseconds:=90000);
  end loop;
end;
$$;
revoke all on function private.dispatch_hosted_links() from public,anon,authenticated,service_role;
select cron.schedule('hosted-link-worker','* * * * *','select private.dispatch_hosted_links()');

create function public.claim_hosted_job(p_environment text,p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  h private.hosted_links%rowtype;
  item private.plaid_items%rowtype;
begin
  update private.hosted_links set ticket=null,lease=gen_random_uuid(),next_check=now()+interval '90 seconds'
    where environment=p_environment and ticket=p_ticket and next_check>now() returning * into h;
  if not found then return null; end if;
  select * into item from private.plaid_items where user_id=h.user_id and environment=h.environment
    and (id=h.target or link_attempt_id=h.attempt_id);
  return jsonb_build_object('id',h.attempt_id,'user_id',h.user_id,'lease',h.lease,'encrypted_link',h.encrypted_link,
    'session_id',h.session_id,'outcome',h.outcome,'update',h.target is not null,'institution',h.institution,
    'item_id',item.plaid_item_id,'ciphertext',item.access_token_ciphertext);
end;
$$;

create function public.begin_hosted_exchange(p_lease uuid,p_institution text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  h private.hosted_links%rowtype;
  result text;
begin
  select * into h from private.hosted_links where lease=p_lease and state='waiting' and target is null
    and next_check>now() for update;
  if not found then return false; end if;
  if h.environment='production' and p_institution is distinct from 'ins_56' then result:='wrong_bank';
  elsif exists(select 1 from private.linked_institutions where user_id=h.user_id
    and environment=h.environment and provider_institution_id=p_institution) then result:='duplicate';
  elsif public.claim_plaid_link_attempt(h.user_id,h.attempt_id,true,h.environment)->>'status'='exchange'
    then result:='exchanging';
  else result:='review'; end if;
  update private.hosted_links set state=result,institution=p_institution,encrypted_link=null,
    lease=case when result='exchanging' then p_lease end where attempt_id=h.attempt_id;
  return result='exchanging';
end;
$$;

-- Save the encrypted Item and advance the job together. A lost response
-- after this commit can only retry discovery. An uncertain exchange freezes.
create function public.checkpoint_hosted_item(p_lease uuid,p_item_id text,p_ciphertext text)
returns void language plpgsql security definer set search_path='' as $$
declare h private.hosted_links%rowtype;
begin
  update private.hosted_links set state='discovering' where lease=p_lease and state='exchanging'
    and target is null returning * into h;
  if not found then raise exception 'Invalid lease'; end if;
  perform public.save_plaid_link_item(h.user_id,h.attempt_id,p_item_id,p_ciphertext,h.environment);
end;
$$;

-- Share the same provider-only upsert for initial discovery and update mode.
create function private.apply_discovery(
  p_user_id uuid, p_attempt_id uuid, p_institution_id text, p_institution_name text, p_accounts jsonb, p_environment text,p_refresh boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item private.plaid_items%rowtype;
  institution_id uuid;
begin
  select * into item from private.plaid_items
  where user_id = p_user_id and link_attempt_id = p_attempt_id and environment = p_environment
  for update;
  if not found then
    raise exception 'Plaid Item unavailable';
  end if;
  if item.discovered_at is not null and not p_refresh then
    return;
  end if;

  if p_environment='production' and (p_institution_id is distinct from 'ins_56'
    or coalesce(jsonb_array_length(p_accounts),0)=0) then
    raise exception 'Expected Chase accounts';
  end if;

  insert into public.institutions (user_id, provider, provider_institution_id, name)
  values (p_user_id, item.provider, p_institution_id, p_institution_name)
  on conflict (user_id, provider, provider_institution_id) do update set name = excluded.name
  returning id into institution_id;

  with upserted_accounts as (
    insert into public.accounts (
      user_id, institution_id, provider, provider_account_id, name, official_name, type, subtype,
      current_balance_minor, available_balance_minor, currency_code, balance_as_of
    )
    select p_user_id, institution_id, item.provider, account.provider_account_id,
      account.name, account.official_name, account.type, account.subtype,
      account.current_balance_minor, account.available_balance_minor, account.currency_code, account.balance_as_of
    from jsonb_to_recordset(p_accounts) as account (
      provider_account_id text, name text, official_name text, type text, subtype text,
      current_balance_minor bigint, available_balance_minor bigint, currency_code text, balance_as_of timestamptz
    )
    order by account.provider_account_id
    on conflict (user_id, provider, provider_account_id) do update set
      institution_id = excluded.institution_id,
      name = excluded.name,
      official_name = excluded.official_name,
      type = excluded.type,
      subtype = excluded.subtype,
      current_balance_minor = excluded.current_balance_minor,
      available_balance_minor = excluded.available_balance_minor,
      currency_code = excluded.currency_code,
      balance_as_of = excluded.balance_as_of
    returning id
  )
  insert into private.plaid_item_accounts (user_id, item_id, account_id)
  select p_user_id, item.id, id from upserted_accounts on conflict (item_id,account_id) do nothing;

  update private.plaid_items set discovered_at = now() where id = item.id;
end;
$$;


revoke all on function private.apply_discovery(uuid,uuid,text,text,jsonb,text,boolean)
  from public,anon,authenticated,service_role;
create or replace function public.finish_plaid_account_discovery(
  p_user_id uuid, p_attempt_id uuid, p_institution_id text, p_institution_name text, p_accounts jsonb, p_environment text default 'sandbox')
returns void
language sql security definer set search_path='' as $$
  select private.apply_discovery(p_user_id,p_attempt_id,p_institution_id,p_institution_name,p_accounts,p_environment,false);
$$;

create function public.finish_hosted_job(p_lease uuid,p_result text,p_institution text default null,
  p_name text default null,p_accounts jsonb default null)
returns void language plpgsql security definer set search_path='' as $$
declare
  h private.hosted_links%rowtype;
  original_attempt uuid;
begin
  select * into h from private.hosted_links where lease=p_lease and next_check>now() for update;
  if not found then raise exception 'Invalid lease'; end if;
  if p_result='ready' then
    if coalesce(jsonb_array_length(p_accounts),0)=0 then raise exception 'Missing accounts'; end if;
    if h.target is not null then
      select i.link_attempt_id into strict original_attempt from private.plaid_items i
        join private.linked_institutions b on i.id=b.id where i.id=h.target
        and i.user_id=h.user_id and i.environment=h.environment and b.provider_institution_id=p_institution;
      perform private.apply_discovery(h.user_id,original_attempt,p_institution,p_name,p_accounts,h.environment,true);
      update private.plaid_items set attention=null,sync_after=now(),sync_failures=0,sync_requested='manual'
        where id=h.target;
    elsif h.state='discovering' and h.institution=p_institution then
      perform public.finish_plaid_account_discovery(h.user_id,h.attempt_id,p_institution,p_name,p_accounts,h.environment);
    else raise exception 'Item mismatch'; end if;
  elsif p_result='waiting' and h.state='waiting' then
    update private.hosted_links set lease=null,next_check=now()+interval '15 seconds' where attempt_id=h.attempt_id;
    return;
  elsif p_result<>'review' and (p_result<>'exited' or h.state<>'waiting') then
    raise exception 'Invalid transition';
  end if;
  update private.hosted_links set state=p_result,lease=null,encrypted_link=null where attempt_id=h.attempt_id;
end;
$$;

create function public.item_attention(p_environment text,p_item text,p_reason text)
returns void language sql security definer set search_path='' as $$
  update private.plaid_items set attention=p_reason,
    sync_requested=case when p_reason is null then 'manual' else sync_requested end,
    sync_after=case when p_reason is null then now() else sync_after end
    where environment=p_environment and plaid_item_id=p_item and discovered_at is not null
      and attention is distinct from p_reason and (p_reason is distinct from 'consent_expiring'
        or attention is distinct from 'login_required');
$$;

-- Keep queued changes while an Item needs credentials. A successful update
-- resumes the same cursor. Consent warnings alone do not stop imports.
create or replace function private.dispatch_transaction_sync(p_worker_url text, p_environment text default 'sandbox')
returns void language plpgsql set search_path = '' as $$
declare
  item private.plaid_items%rowtype;
  ticket uuid;
begin
  for item in
    select i.* from private.plaid_items i
    left join private.sync_runs r on r.item_id = i.id and r.finished_at is null
    where i.environment=p_environment and i.discovered_at is not null and (
      (r.id is null and i.attention is distinct from 'login_required' and i.sync_requested is not null and i.sync_after <= now())
      or r.lease_until <= now()
    ) order by i.sync_after limit 8 for update of i skip locked
  loop
    update private.sync_runs set finished_at = now(), status = 'failed',
      error_code = 'lease_expired', dispatch_token = null
      where item_id = item.id and finished_at is null and lease_until <= now();
    if found then
      update private.plaid_items set sync_requested = coalesce(sync_requested, 'retry'),
        last_error_code = 'lease_expired', sync_failures = sync_failures + 1,
        sync_after = now() + interval '1 minute' * (1 << least(sync_failures, 6))
        where id = item.id;
      continue;
    end if;

    insert into private.sync_runs(user_id, item_id, reason, status, lease_until)
      values(item.user_id, item.id, item.sync_requested, 'queued', now() + interval '90 seconds')
      returning dispatch_token into ticket;
    update private.plaid_items set sync_requested = null where id = item.id;
    perform net.http_post(url := p_worker_url, body := jsonb_build_object('ticket', ticket),
      timeout_milliseconds := 120000);
  end loop;
end;
$$;

create or replace function public.fail_transaction_sync(p_run_id uuid, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  item private.plaid_items%rowtype := private.lock_transaction_sync(p_run_id);
begin
  if p_error is null or p_error not in ('login_required','invalid_data','provider_error','pagination_error',
    'token_unavailable','write_failed','webhook_registration_failed') then
    raise exception 'Invalid failure code';
  end if;
  update private.sync_runs set status = 'failed', finished_at = now(), error_code = p_error
    where id = p_run_id;
  update private.plaid_items set last_error_code = p_error,
    attention=case when p_error='login_required' then p_error else attention end, sync_failures = sync_failures + 1,
    sync_requested = coalesce(sync_requested, 'retry'),
    sync_after = now() + interval '1 minute' * (1 << least(sync_failures, 6))
    where id = item.id;
end;
$$;

revoke all on function public.hosted_status(uuid,text,text),
  public.reserve_hosted_link(uuid,text,text,uuid),
  public.publish_hosted_link(uuid,text,text,timestamptz),
  public.hosted_event(text,text,text,text),
  public.claim_hosted_job(text,uuid),
  public.begin_hosted_exchange(uuid,text),
  public.checkpoint_hosted_item(uuid,text,text),
  public.finish_hosted_job(uuid,text,text,text,jsonb),
  public.item_attention(text,text,text) from public,anon,authenticated;
grant execute on function public.hosted_status(uuid,text,text),
  public.reserve_hosted_link(uuid,text,text,uuid),
  public.publish_hosted_link(uuid,text,text,timestamptz),
  public.hosted_event(text,text,text,text),
  public.claim_hosted_job(text,uuid),
  public.begin_hosted_exchange(uuid,text),
  public.checkpoint_hosted_item(uuid,text,text),
  public.finish_hosted_job(uuid,text,text,text,jsonb),
  public.item_attention(text,text,text) to service_role;
