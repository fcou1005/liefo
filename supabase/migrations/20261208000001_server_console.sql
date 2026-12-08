-- Server console (DECISIONS D-105): the live day without a browser, in the Edge Function liefo-tick.
-- pg_cron looks every minute whether something is open and no browser console works; only then it starts a
-- run (at most one minute). A quiet minute costs no function call, as with the offline alarm (D-97).

-- engine_state row 'server': {enabled, run, until, busy, clean, last}. The lease is taken in one statement,
-- so two starts (cron and a call from liefo) never run at the same time.
create function public.liefo_server_lease(p_run text, p_until bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  got boolean;
begin
  insert into public.engine_state (id, data) values ('server', '{}'::jsonb) on conflict (id) do nothing;
  update public.engine_state
     set data = data || jsonb_build_object('run', p_run, 'until', p_until, 'clean', false), updated_at = now()
   where id = 'server'
     and (coalesce((data ->> 'until')::bigint, 0) < now_ms or data ->> 'run' = p_run)
  returning true into got;
  return coalesce(got, false);
end;
$$;

create function public.liefo_server_release(p_run text, p_patch jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.engine_state
     set data = data || p_patch || '{"until": 0}'::jsonb, updated_at = now()
   where id = 'server' and data ->> 'run' = p_run;
$$;

create function public.liefo_server_patch(p_patch jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.engine_state (id, data) values ('server', p_patch)
  on conflict (id) do update set data = public.engine_state.data || excluded.data, updated_at = now();
$$;

revoke execute on function public.liefo_server_lease(text, bigint) from public, anon, authenticated;
revoke execute on function public.liefo_server_release(text, jsonb) from public, anon, authenticated;
revoke execute on function public.liefo_server_patch(jsonb) from public, anon, authenticated;
grant execute on function public.liefo_server_lease(text, bigint) to service_role;
grant execute on function public.liefo_server_release(text, jsonb) to service_role;
grant execute on function public.liefo_server_patch(jsonb) to service_role;

create function public.liefo_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st record;
  srv jsonb;
  holder text;
  tok text;
  berlin timestamp := now() at time zone 'Europe/Berlin';
  m numeric := extract(hour from berlin) * 60 + extract(minute from berlin);
  night boolean := m >= 30 and m < 630;
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  calls boolean;
  work boolean;
begin
  select data, updated_at into st from public.engine_state where id = 'main';
  if not found or jsonb_typeof(st.data -> 'live') is distinct from 'object'
     or coalesce((st.data ->> 'stopped')::boolean, false) then
    return;
  end if;
  select data into srv from public.engine_state where id = 'server';
  if coalesce((srv ->> 'enabled')::boolean, true) = false or coalesce((srv ->> 'until')::bigint, 0) > now_ms then
    return;
  end if;
  holder := st.data ->> 'consoleId';
  -- a browser console is working (it reports at least every 20 s)
  if holder is distinct from 'liefo-server' and st.updated_at > now() - interval '60 seconds' then
    return;
  end if;
  calls := exists (select 1 from public.rpc_queue where response is null and coalesce((payload ->> 'deferred')::boolean, false) = false);
  -- a browser in its night rest (D-102) keeps the night; only a call that waits for an answer goes to the server
  if holder is distinct from 'liefo-server' and coalesce((st.data ->> 'restUntil')::bigint, 0) + 120000 > now_ms and not calls then
    return;
  end if;
  work := calls
    or coalesce((srv ->> 'busy')::boolean, false)
    or (not night and exists (select 1 from public.rpc_queue where response is null))
    or exists (select 1 from public.orders where status not in ('delivered', 'cancelled', 'rejected', 'failed'))
    or exists (select 1 from public.webhook_deliveries where status in ('pending', 'retrying'));
  if not work then
    return;
  end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'liefo_cron';
  if tok is null then
    return;
  end if;
  perform net.http_post(
    url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo-tick/cron/tick',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
    timeout_milliseconds := 15000
  );
end;
$$;

revoke execute on function public.liefo_tick() from public, anon, authenticated;

select cron.schedule('liefo-tick', '* * * * *', 'select public.liefo_tick()');

-- Offline alarm with the server console on: a silent browser is no outage, calls that nobody answers for
-- 2 minutes are (deferred new orders only by day). Without it, as before (D-97).
create or replace function public.liefo_watch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st record;
  alerted boolean;
  gone boolean;
  server boolean;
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
  select coalesce((data ->> 'enabled')::boolean, true) into server from public.engine_state where id = 'server';
  server := coalesce(server, true);
  gone := jsonb_typeof(st.data -> 'live') = 'object'
    and coalesce((st.data ->> 'stopped')::boolean, false) = false
    and case
      when server then exists (
        select 1 from public.rpc_queue
         where response is null and created_at < now() - interval '2 minutes'
           and (coalesce((payload ->> 'deferred')::boolean, false) = false or not (h >= 0.5 and h < 10.5)))
      else st.updated_at < now() - interval '2 minutes'
    end;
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
