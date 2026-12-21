create table private.plaid_link_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  claimed_at timestamptz,
  unique (user_id, id)
);

create table private.plaid_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  link_attempt_id uuid not null unique,
  plaid_item_id text not null unique,
  access_token_ciphertext text not null,
  discovered_at timestamptz,
  unique (user_id, id),
  foreign key (user_id, link_attempt_id) references private.plaid_link_attempts (user_id, id)
    on delete cascade
);

create table private.plaid_item_accounts (
  user_id uuid not null,
  item_id uuid not null,
  account_id uuid not null,
  primary key (item_id, account_id),
  foreign key (user_id, item_id) references private.plaid_items (user_id, id) on delete cascade,
  foreign key (user_id, account_id) references public.accounts (user_id, id) on delete cascade
);

create index plaid_item_accounts_owner_account_idx on private.plaid_item_accounts (user_id, account_id);

revoke all on private.plaid_link_attempts, private.plaid_items, private.plaid_item_accounts
  from public, anon, authenticated, service_role;

-- Plaid can omit the ISO currency or report an unofficial denomination.
alter table public.accounts alter column currency_code drop not null;
alter table public.accounts add constraint accounts_currency_required_for_balances check (
  currency_code is not null or (
    provider is not distinct from 'plaid_sandbox'
    and current_balance_minor is null and available_balance_minor is null
  )
);

create function public.create_plaid_link_attempt(p_user_id uuid, p_expires_at timestamptz)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into private.plaid_link_attempts (user_id, expires_at)
  values (p_user_id, p_expires_at)
  returning id;
$$;

create function public.claim_plaid_link_attempt(p_user_id uuid, p_attempt_id uuid, p_has_token boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt private.plaid_link_attempts%rowtype;
  item private.plaid_items%rowtype;
begin
  select * into attempt from private.plaid_link_attempts
  where user_id = p_user_id and id = p_attempt_id
  for update;
  if not found then
    return jsonb_build_object('status', 'restart');
  end if;

  select * into item from private.plaid_items
  where user_id = p_user_id and link_attempt_id = attempt.id;
  if found then
    if item.discovered_at is not null then
      return jsonb_build_object('status', 'ready');
    end if;
    return jsonb_build_object(
      'status', 'discover',
      'item_id', item.plaid_item_id,
      'ciphertext', item.access_token_ciphertext
    );
  end if;

  if attempt.claimed_at is not null then
    -- An exchange can be in flight. Never reuse a token after a claim times out.
    if attempt.claimed_at > now() - interval '1 minute' then
      return jsonb_build_object('status', 'busy');
    end if;
  elsif p_has_token and attempt.expires_at > now() then
    update private.plaid_link_attempts set claimed_at = now() where id = attempt.id;
    return jsonb_build_object('status', 'exchange');
  end if;

  return jsonb_build_object('status', 'restart');
end;
$$;

create function public.save_plaid_link_item(
  p_user_id uuid, p_attempt_id uuid, p_item_id text, p_ciphertext text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from private.plaid_link_attempts
  where user_id = p_user_id and id = p_attempt_id and claimed_at is not null
  for update;
  if not found then
    raise exception 'Invalid Plaid link attempt';
  end if;

  insert into private.plaid_items (user_id, link_attempt_id, plaid_item_id, access_token_ciphertext)
  values (p_user_id, p_attempt_id, p_item_id, p_ciphertext)
  on conflict (link_attempt_id) do nothing;
end;
$$;

create function public.finish_plaid_account_discovery(
  p_user_id uuid, p_attempt_id uuid, p_institution_id text, p_institution_name text, p_accounts jsonb
)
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
  where user_id = p_user_id and link_attempt_id = p_attempt_id
  for update;
  if not found then
    raise exception 'Plaid Item unavailable';
  end if;
  if item.discovered_at is not null then
    return;
  end if;

  insert into public.institutions (user_id, provider, provider_institution_id, name)
  values (p_user_id, 'plaid_sandbox', p_institution_id, p_institution_name)
  on conflict (user_id, provider, provider_institution_id) do update set name = excluded.name
  returning id into institution_id;

  with upserted_accounts as (
    insert into public.accounts (
      user_id, institution_id, provider, provider_account_id, name, official_name, type, subtype,
      current_balance_minor, available_balance_minor, currency_code, balance_as_of
    )
    select p_user_id, institution_id, 'plaid_sandbox', account.provider_account_id,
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
  select p_user_id, item.id, id from upserted_accounts;

  update private.plaid_items set discovered_at = now() where id = item.id;
end;
$$;

revoke all on function public.create_plaid_link_attempt(uuid, timestamptz),
  public.claim_plaid_link_attempt(uuid, uuid, boolean),
  public.save_plaid_link_item(uuid, uuid, text, text),
  public.finish_plaid_account_discovery(uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;

grant execute on function public.create_plaid_link_attempt(uuid, timestamptz),
  public.claim_plaid_link_attempt(uuid, uuid, boolean),
  public.save_plaid_link_item(uuid, uuid, text, text),
  public.finish_plaid_account_discovery(uuid, uuid, text, text, jsonb)
  to service_role;
