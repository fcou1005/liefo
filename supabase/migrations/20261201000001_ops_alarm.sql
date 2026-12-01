-- Offline alarm on the dispatcher's phone (DECISIONS D-97).
-- pg_cron looks at the console state every minute inside the database. Only when the console has been
-- silent for 2 minutes during service hours, or when an alarm can end, it calls the Edge Function,
-- which sends the Web Push. A normal minute therefore costs no function call.

create extension if not exists pg_net with schema extensions;

-- phones that get the alarm; signed up with a one-time code from a console
create table public.ops_push (
  endpoint text primary key,
  subscription jsonb not null,
  label text not null default '',
  created_at timestamptz not null default now()
);
alter table public.ops_push enable row level security;
revoke all on public.ops_push from anon, authenticated;
grant all on public.ops_push to service_role;

-- token between cron and the function, generated here so nobody types it (D-40)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'liefo_cron') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'liefo_cron',
      'Liefo: pg_cron -> Edge Function /cron/watch'
    );
  end if;
end;
$$;

create function public.liefo_watch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st record;
  alerted boolean;
  gone boolean;
  berlin timestamp := now() at time zone 'Europe/Berlin';
  h numeric := extract(hour from berlin) + extract(minute from berlin) / 60.0;
  tok text;
begin
  select data, updated_at into st from public.engine_state where id = 'main';
  if not found then
    return;
  end if;
  select coalesce((data ->> 'alerted')::boolean, false) into alerted from public.engine_state where id = 'ops';
  alerted := coalesce(alerted, false);
  gone := jsonb_typeof(st.data -> 'live') = 'object'
    and coalesce((st.data ->> 'stopped')::boolean, false) = false
    and st.updated_at < now() - interval '2 minutes';
  if not ((gone and not alerted and h >= 11 and h < 23.5 and exists (select 1 from public.ops_push))
          or (alerted and not gone)) then
    return;
  end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'liefo_cron';
  if tok is null then
    return;
  end if;
  perform net.http_post(
    url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/watch',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
    timeout_milliseconds := 15000
  );
end;
$$;

revoke execute on function public.liefo_watch() from public, anon, authenticated;

select cron.schedule('liefo-watch', '* * * * *', 'select public.liefo_watch()');
