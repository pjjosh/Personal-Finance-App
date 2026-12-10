create function private.provision_user(owner_id uuid)
returns void
language sql
set search_path = ''
as $$
  insert into public.profiles (user_id)
  values (owner_id)
  on conflict (user_id) do nothing;

  insert into public.categories (user_id, category_key, name)
  select owner_id, defaults.category_key, defaults.name
  from (values
    ('uncategorized', 'Uncategorized'),
    ('income', 'Income'),
    ('housing', 'Housing'),
    ('utilities', 'Utilities'),
    ('groceries', 'Groceries'),
    ('dining', 'Dining'),
    ('transportation', 'Transportation'),
    ('shopping', 'Shopping'),
    ('health', 'Health'),
    ('entertainment', 'Entertainment'),
    ('travel', 'Travel')
  ) as defaults (category_key, name)
  on conflict (user_id, category_key) do nothing;
$$;

revoke all on function private.provision_user(uuid) from public, anon, authenticated;

create function private.provision_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.provision_user(new.id);
  return new;
end;
$$;

revoke all on function private.provision_auth_user() from public, anon, authenticated;

create trigger provision_finance_user
after insert on auth.users
for each row execute function private.provision_auth_user();

select private.provision_user(id) from auth.users;
