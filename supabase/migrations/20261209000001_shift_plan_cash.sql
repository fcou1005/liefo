-- Shift plan and cash (DECISIONS D-120 to D-130). Replaces the shift_wishes migration of 08.12., which was
-- never applied.
--
-- shift_wishes: when a driver can work in the next seven days, entered in the driver app (D-120), and the
-- window the dispatcher confirmed (D-122). Minutes after midnight Berlin, half-hour steps. reminded_at: the
-- reminder 30 minutes before the confirmed start went out. cancelled_at/cancel_reason: the driver called a
-- confirmed shift off (D-126). swap_offered_at/swap_to: the driver offered it for a swap and who wants it (D-130).
-- cash_handovers: cash a driver handed to the dispatcher (D-123), per business day (Berlin, changes at 4 am
-- like the live day, D-72).
-- Only the Edge Function reads and writes (RLS without policies, as everywhere).
create table public.shift_wishes (
  driver_id text not null,
  day date not null,
  from_min smallint not null check (from_min between 600 and 1440 and from_min % 30 = 0),
  to_min smallint not null check (to_min between 600 and 1440 and to_min % 30 = 0 and to_min >= from_min + 60),
  confirmed_from smallint check (confirmed_from % 30 = 0),
  confirmed_to smallint check (confirmed_to % 30 = 0),
  confirmed_at timestamptz,
  reminded_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) between 3 and 120),
  swap_offered_at timestamptz,
  swap_to text,
  updated_at timestamptz not null default now(),
  primary key (driver_id, day),
  check ((confirmed_from is null) = (confirmed_to is null)),
  check (confirmed_from is null or (confirmed_from >= from_min and confirmed_to <= to_min and confirmed_to >= confirmed_from + 60)),
  check (cancelled_at is null or (confirmed_from is not null and cancel_reason is not null)),
  check (swap_offered_at is null or (confirmed_from is not null and cancelled_at is null)),
  check (swap_to is null or (swap_offered_at is not null and swap_to <> driver_id))
);
alter table public.shift_wishes enable row level security;
create index shift_wishes_day_idx on public.shift_wishes (day);

create table public.cash_handovers (
  id bigint generated always as identity primary key,
  driver_id text not null,
  day date not null,
  cents integer not null check (cents between -100000 and 1000000),
  created_at timestamptz not null default now()
);
alter table public.cash_handovers enable row level security;
create index cash_handovers_day_idx on public.cash_handovers (day);

-- the daily retention job also forgets past wishes and cash handovers older than 90 days
create or replace function public.liefo_retention()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.rpc_queue where created_at < now() - interval '1 day';
  delete from public.webhook_inbox where received_at < now() - interval '1 day';
  delete from public.login_attempts where at < now() - interval '1 day';
  delete from public.console_pairing where expires_at < now() - interval '1 day';
  delete from public.push_sent where sent_at < now() - interval '2 days';
  delete from public.customer_push where created_at < now() - interval '2 days';
  delete from public.driver_sessions where created_at < now() - interval '7 days';
  delete from public.shift_wishes where day < (now() at time zone 'Europe/Berlin')::date;
  delete from public.cash_handovers where created_at < now() - interval '90 days';
  update public.customers
     set data = data || jsonb_build_object(
           'name', 'gelöscht', 'phone', '', 'address', '', 'note', '',
           'location', jsonb_build_array(round((data->'location'->>0)::numeric, 2), round((data->'location'->>1)::numeric, 2)))
   where updated_at < now() - interval '30 days' and data->>'name' is distinct from 'gelöscht';
  update public.orders
     set data = data - 'deliveryNote' - 'trackingToken'
   where updated_at < now() - interval '30 days' and (data ? 'deliveryNote' or data ? 'trackingToken');
end;
$$;

-- liefo-watch (D-97 ff.) gains three cheap SQL checks; a function call only when one fires: the wish
-- reminder at 18:00 (D-125), the shift reminders 30 min before a confirmed start (D-122), and at 23:45 the
-- cash still out with drivers to the alarm phones (D-127).
create or replace function public.liefo_watch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st record;
  ops jsonb;
  live boolean;
  alerted boolean;
  gone boolean;
  server boolean;
  phones boolean;
  alarm boolean;
  weekly boolean;
  berlin timestamp := now() at time zone 'Europe/Berlin';
  h numeric := extract(hour from berlin) + extract(minute from berlin) / 60.0;
  wk text := to_char(berlin, 'IYYY-"W"IW');
  day text := to_char(berlin, 'YYYY-MM-DD');
  who text;
  overload boolean;
  since bigint;
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  now_min int := extract(hour from berlin)::int * 60 + extract(minute from berlin)::int;
  wishrem boolean;
  shiftrem boolean;
  cashcheck boolean;
  tok text;
begin
  select data, updated_at into st from public.engine_state where id = 'main';
  if not found then
    return;
  end if;
  live := jsonb_typeof(st.data -> 'live') = 'object' and coalesce((st.data ->> 'stopped')::boolean, false) = false;

  if live and h >= 10 + 55 / 60.0 and h < 11
     and not exists (select 1 from public.rpc_queue where payload ->> 'selftest' = 'true' and created_at > now() - interval '12 hours') then
    insert into public.rpc_queue (kind, payload)
    select 'api', jsonb_build_object('restaurantId', r.id, 'request', jsonb_build_object('method', 'GET', 'path', '/api/v1/restaurant'), 'selftest', true)
      from public.restaurants r
     order by r.id
     limit 1;
  end if;

  select data into ops from public.engine_state where id = 'ops';
  alerted := coalesce((ops ->> 'alerted')::boolean, false);
  select coalesce((data ->> 'enabled')::boolean, true) into server from public.engine_state where id = 'server';
  server := coalesce(server, true);
  phones := exists (select 1 from public.ops_push);
  -- with the server console on, a silent browser is no outage, calls nobody answers for 2 minutes are (D-105);
  -- an unanswered self-test counts either way (D-106)
  gone := live and (
    exists (
      select 1 from public.rpc_queue
       where response is null and payload ->> 'selftest' = 'true' and created_at < now() - interval '2 minutes')
    or case
      when server then exists (
        select 1 from public.rpc_queue
         where response is null and created_at < now() - interval '2 minutes'
           and (coalesce((payload ->> 'deferred')::boolean, false) = false or not (h >= 0.5 and h < 10.5)))
      else st.updated_at < now() - interval '2 minutes'
    end);
  -- availability (D-111): who could answer calls in this minute
  who := case
    when st.updated_at > now() - interval '60 seconds' then case when st.data ->> 'consoleId' = 'liefo-server' then 'server' else 'browser' end
    when not live or h < 11 or h >= 23.5 then null
    when gone or not server then 'down'
    else 'ready'
  end;
  if who is not null then
    insert into public.engine_state (id, data) values ('uptime', '{}'::jsonb) on conflict (id) do nothing;
    update public.engine_state
       set data = (data - coalesce((select array_agg(k) from jsonb_object_keys(data) k where k < to_char(berlin - interval '14 days', 'YYYY-MM-DD')), '{}'::text[]))
                  || jsonb_build_object(day, coalesce(data -> day, '{}'::jsonb) || jsonb_build_object(who, coalesce((data -> day ->> who)::int, 0) + 1)),
           updated_at = now()
     where id = 'uptime';
  end if;

  alarm := (gone and not alerted and h >= 11 and h < 23.5 and phones) or (alerted and not gone);
  weekly := extract(isodow from berlin) = 1 and h >= 10.5 and h < 10.75 and phones and coalesce(ops ->> 'weekly', '') <> wk;
  -- overload alarm (D-114): once per overload episode, after 15 minutes, while a console reports it
  since := case when jsonb_typeof(st.data -> 'capacity' -> 'sinceMs') = 'number' then (st.data -> 'capacity' ->> 'sinceMs')::bigint end;
  overload := coalesce(
    st.updated_at > now() - interval '60 seconds'
    and st.data -> 'capacity' ->> 'level' = 'overload'
    and since is not null and since < now_ms - 15 * 60000
    and h >= 11 and h < 23.5 and phones
    and coalesce((ops ->> 'overload')::bigint, 0) <> since, false);
  -- 18:00: drivers without a wish for tomorrow hear of the gaps (D-125), once a day
  wishrem := live and h >= 18 and h < 18.25 and coalesce(ops ->> 'wishReminder', '') <> day
    and exists (select 1 from public.push_subscriptions);
  -- 30 minutes before a confirmed shift: a reminder to the driver (D-122)
  shiftrem := live and exists (
    select 1 from public.shift_wishes w
     where w.day = berlin::date and w.confirmed_from is not null and w.reminded_at is null and w.cancelled_at is null
       and w.confirmed_from between now_min and now_min + 30);
  -- 23:45: cash for orders paid on delivery that nobody handed over yet (D-127), once a day
  cashcheck := live and h >= 23.75 and phones and coalesce(ops ->> 'cashCheck', '') <> day
    and exists (select 1 from public.orders o where o.status = 'delivered' and o.data ->> 'paid' = 'false');
  if not (alarm or weekly or overload or wishrem or shiftrem or cashcheck) then
    return;
  end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'liefo_cron';
  if tok is null then
    return;
  end if;
  if weekly then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('weekly', wk))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('weekly', wk), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/weekly',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if overload then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('overload', since))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('overload', since), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/overload',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if wishrem then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('wishReminder', day))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('wishReminder', day), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/wish-reminder',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if shiftrem then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/shift-reminders',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if cashcheck then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('cashCheck', day))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('cashCheck', day), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/cash-check',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if alarm then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/watch',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
end;
$$;
