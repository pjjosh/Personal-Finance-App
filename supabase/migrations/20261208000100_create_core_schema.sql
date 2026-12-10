create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  timezone text not null default 'America/Los_Angeles',
  currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$')
);

create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text,
  provider_institution_id text,
  name text not null,
  logo_url text,
  primary_color text,
  unique (user_id, id),
  unique (user_id, provider, provider_institution_id),
  check ((provider is null) = (provider_institution_id is null))
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  institution_id uuid,
  provider text,
  provider_account_id text,
  name text not null,
  official_name text,
  nickname text,
  type text not null,
  subtype text,
  current_balance_minor bigint,
  available_balance_minor bigint,
  currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
  is_hidden boolean not null default false,
  is_active boolean not null default true,
  balance_as_of timestamptz,
  unique (user_id, id),
  unique (user_id, provider, provider_account_id),
  foreign key (user_id, institution_id) references public.institutions (user_id, id),
  check ((provider is null) = (provider_account_id is null))
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  category_key text not null check (category_key ~ '^[a-z][a-z0-9_]*$'),
  name text not null,
  unique (user_id, id),
  unique (user_id, category_key)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid not null,
  provider text,
  provider_transaction_id text,
  pending_transaction_provider_id text,
  transaction_date date not null,
  authorized_at timestamptz,
  posted_at timestamptz,
  merchant_name_raw text,
  merchant_name_clean text,
  merchant_name_override text,
  description_raw text,
  amount_minor bigint not null,
  currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
  pending boolean not null default false,
  provider_category_primary text,
  provider_category_detailed text,
  category_id uuid,
  category_source text,
  cashflow_type text not null check (
    cashflow_type in ('income', 'expense', 'transfer', 'investment', 'adjustment')
  ),
  cashflow_source text,
  is_transfer boolean generated always as (cashflow_type = 'transfer') stored,
  transfer_group_id uuid,
  note text,
  excluded_from_budget boolean not null default false,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider, provider_transaction_id),
  foreign key (user_id, account_id) references public.accounts (user_id, id),
  foreign key (user_id, category_id) references public.categories (user_id, id),
  check ((provider is null) = (provider_transaction_id is null))
);

create index transactions_user_date_idx on public.transactions (user_id, transaction_date desc);
create index transactions_account_date_idx on public.transactions (account_id, transaction_date desc);
create index transactions_user_category_date_idx
  on public.transactions (user_id, category_id, transaction_date desc);
create index accounts_user_institution_idx on public.accounts (user_id, institution_id);

revoke all on public.profiles, public.institutions, public.accounts,
  public.categories, public.transactions from public, anon, authenticated, service_role;
grant select on public.profiles, public.institutions, public.accounts,
  public.categories, public.transactions to authenticated;
grant select, insert, update, delete on public.profiles, public.institutions,
  public.accounts, public.categories, public.transactions to service_role;

alter table public.profiles enable row level security;
alter table public.institutions enable row level security;
alter table public.accounts enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;

create policy "Owner reads profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Owner reads institutions" on public.institutions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Owner reads accounts" on public.accounts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Owner reads categories" on public.categories
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Owner reads transactions" on public.transactions
  for select to authenticated using ((select auth.uid()) = user_id);

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public, anon, authenticated;

create trigger transactions_set_updated_at
before update on public.transactions
for each row execute function private.set_updated_at();
