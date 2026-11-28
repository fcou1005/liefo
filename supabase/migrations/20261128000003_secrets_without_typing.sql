-- Secrets without typing them anywhere (DECISIONS D-40).

-- Console tokens are created in the dispatcher's browser and never leave it; only their SHA-256 is stored.
-- A hash is registered by someone with access to the Supabase project (dashboard or SQL), not over HTTP.
create table public.console_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  label text not null default '',
  created_at timestamptz not null default now()
);
alter table public.console_tokens enable row level security;
revoke all on public.console_tokens from anon, authenticated;
grant select, insert, update, delete on public.console_tokens to service_role;

-- The Edge Function keeps its generated VAPID key pair in Supabase Vault (encrypted at rest).
-- Only the service role may call these two functions.
create function public.liefo_get_secret(p_name text)
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1;
$$;

-- Stores a secret once. A concurrent second writer loses quietly and reads the first value afterwards.
create function public.liefo_put_secret(p_name text, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from vault.secrets where name = p_name) then
    perform vault.create_secret(p_secret, p_name, 'Liefo Edge Function');
  end if;
exception
  when unique_violation then null;
end;
$$;

revoke execute on function public.liefo_get_secret(text) from public, anon, authenticated;
revoke execute on function public.liefo_put_secret(text, text) from public, anon, authenticated;
grant execute on function public.liefo_get_secret(text) to service_role;
grant execute on function public.liefo_put_secret(text, text) to service_role;
