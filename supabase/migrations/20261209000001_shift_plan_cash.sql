-- Shift plan and cash (DECISIONS D-120 to D-144). Replaces the shift_wishes migration of 08.12., which was
-- never applied.
--
-- shift_wishes: when a driver can work in the next seven days, entered in the driver app (D-120), and the
-- window the dispatcher confirmed (D-122). Minutes after midnight Berlin, half-hour steps. reminded_at: the
-- reminder 30 minutes before the confirmed start went out. cancelled_at/cancel_reason: the driver called a
-- confirmed shift off (D-126). swap_offered_at/swap_to: the driver offered it for a swap and who wants it (D-130).
-- noshow_at: 15 minutes after the confirmed start the driver had not started, the alarm went out (D-131).
-- driver_limits: a monthly earnings limit per driver, e.g. for a mini job (D-133).
-- wish_patterns: a standing weekly wish ("every Wednesday 11–15"); the daily job turns it into a wish for the
-- day that enters the seven-day window, so a single day the driver deleted stays deleted (D-139).
-- driver_absences: days a driver is away ("20. to 27."): no weekly wish, no evening reminder (D-142).
-- driver_prefs: the most a driver wants to work per week, set in the driver app (D-144).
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
  noshow_at timestamptz,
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

create table public.wish_patterns (
  driver_id text not null,
  weekday smallint not null check (weekday between 1 and 7),
  from_min smallint not null check (from_min between 600 and 1440 and from_min % 30 = 0),
  to_min smallint not null check (to_min between 600 and 1440 and to_min % 30 = 0 and to_min >= from_min + 60),
  updated_at timestamptz not null default now(),
  primary key (driver_id, weekday)
);
alter table public.wish_patterns enable row level security;

create table public.driver_absences (
  driver_id text not null,
  from_day date not null,
  to_day date not null,
  created_at timestamptz not null default now(),
  primary key (driver_id, from_day),
  check (to_day >= from_day and to_day <= from_day + 60)
);
alter table public.driver_absences enable row level security;

create table public.driver_prefs (
  driver_id text primary key,
  max_week_min smallint check (max_week_min between 60 and 4200 and max_week_min % 60 = 0),
  updated_at timestamptz not null default now()
);
alter table public.driver_prefs enable row level security;

create table public.driver_limits (
  driver_id text primary key,
  monthly_cap_cents integer not null check (monthly_cap_cents between 100 and 10000000),
  updated_at timestamptz not null default now()
);
alter table public.driver_limits enable row level security;

-- the daily retention job also forgets wishes before yesterday (yesterday's confirmed shifts go into the day
-- report, which may be written later in the morning, D-132), cash handovers older than 90 days and absences
-- that ended, and turns weekly patterns into a wish for the day seven days ahead unless the driver is away
-- then (D-139, D-142)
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
  delete from public.shift_wishes where day < (now() at time zone 'Europe/Berlin')::date - 1;
  delete from public.cash_handovers where created_at < now() - interval '90 days';
  delete from public.driver_absences where to_day < (now() at time zone 'Europe/Berlin')::date - 1;
  insert into public.shift_wishes (driver_id, day, from_min, to_min)
  select p.driver_id, (now() at time zone 'Europe/Berlin')::date + 7, p.from_min, p.to_min
    from public.wish_patterns p
   where p.weekday = extract(isodow from (now() at time zone 'Europe/Berlin')::date + 7)
     and not exists (
       select 1 from public.driver_absences a
        where a.driver_id = p.driver_id
          and (now() at time zone 'Europe/Berlin')::date + 7 between a.from_day and a.to_day)
  on conflict (driver_id, day) do nothing;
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

-- liefo-watch (D-97 ff.) gains five cheap SQL checks; a function call only when one fires: the wish
-- reminder at 18:00 (D-125, D-145), the shift reminders 30 min before a confirmed start (D-122), at 23:45 the cash
-- still out with drivers (D-127), a driver who has not started 15 min after a confirmed start (D-131), and on
-- Monday at 9:00 each driver's confirmed shifts of the week (D-135).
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
  noshow boolean;
  weekplan boolean;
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
  -- 18:00: drivers without a wish for tomorrow hear of the gaps (D-125), the alarm phones of the hours still
  -- without confirmed drivers (D-145), once a day
  wishrem := live and h >= 18 and h < 18.25 and coalesce(ops ->> 'wishReminder', '') <> day
    and (phones or exists (select 1 from public.push_subscriptions));
  -- 30 minutes before a confirmed shift: a reminder to the driver (D-122)
  shiftrem := live and exists (
    select 1 from public.shift_wishes w
     where w.day = berlin::date and w.confirmed_from is not null and w.reminded_at is null and w.cancelled_at is null
       and w.confirmed_from between now_min and now_min + 30);
  -- 23:45: cash for orders paid on delivery that nobody handed over yet (D-127), once a day
  cashcheck := live and h >= 23.75 and phones and coalesce(ops ->> 'cashCheck', '') <> day
    and exists (select 1 from public.orders o where o.status = 'delivered' and o.data ->> 'paid' = 'false');
  -- 15 to 60 minutes after a confirmed start, the driver is still off duty (D-131)
  noshow := live and exists (
    select 1 from public.shift_wishes w join public.drivers d on d.id = w.driver_id
     where w.day = berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.noshow_at is null
       and w.confirmed_from between now_min - 60 and now_min - 15 and d.status = 'offline');
  -- Monday 9:00: the week's confirmed shifts to each driver (D-135), once a week
  weekplan := live and extract(isodow from berlin) = 1 and h >= 9 and h < 9.25 and coalesce(ops ->> 'weekPlan', '') <> wk
    and exists (select 1 from public.shift_wishes w where w.confirmed_from is not null and w.cancelled_at is null and w.day between berlin::date and berlin::date + 6);
  if not (alarm or weekly or overload or wishrem or shiftrem or cashcheck or noshow or weekplan) then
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
  if noshow then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/no-show',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if weekplan then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('weekPlan', wk))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('weekPlan', wk), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/week-plan',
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
