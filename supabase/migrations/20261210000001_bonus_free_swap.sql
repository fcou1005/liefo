-- Bonus for open shifts, free today, swaps without approval, rising bonus (DECISIONS D-157, D-159 to D-161).
--
-- open_shifts.bonus_cents: what the dispatcher adds on top of the tariff for taking the shift (D-157); it moves to
-- shift_wishes.bonus_cents when the shift is confirmed and from there into the day report.
-- driver_free: a driver says he can still work today until a time (D-159); only today counts.
-- plan_settings.auto_swap: Liefo approves a swap itself when no limit stands in the way (D-160).
-- open_shifts.bonus_step_cents / bonus_max_cents / bonus_raised_at: the bonus rises every 2 hours (D-161); liefo-watch
-- calls /cron/bonus-up when one is due.
-- Only the Edge Function reads and writes (RLS without policies, as everywhere).
alter table public.open_shifts add column bonus_cents integer not null default 0 check (bonus_cents between 0 and 10000);
alter table public.shift_wishes add column bonus_cents integer not null default 0 check (bonus_cents between 0 and 10000);

create table public.driver_free (
  driver_id text primary key,
  day date not null,
  until_min smallint not null check (until_min between 600 and 1440 and until_min % 30 = 0),
  created_at timestamptz not null default now()
);
alter table public.driver_free enable row level security;

alter table public.plan_settings add column auto_swap boolean not null default false;

-- an open shift nobody took gets more bonus by itself (D-161): every 2 hours by the step, up to the maximum
alter table public.open_shifts
  add column bonus_step_cents integer not null default 0 check (bonus_step_cents between 0 and 2000),
  add column bonus_max_cents integer not null default 0 check (bonus_max_cents between 0 and 10000),
  add column bonus_raised_at timestamptz;

-- the daily retention job also forgets yesterday's "free today"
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
  delete from public.open_shifts where day < (now() at time zone 'Europe/Berlin')::date - 1;
  delete from public.timesheet_acks where created_at < now() - interval '400 days';
  delete from public.driver_free where day < (now() at time zone 'Europe/Berlin')::date;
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

-- liefo-watch as in open_shifts_seen, plus the rising bonus of open shifts (D-161)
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
  monthack boolean;
  bonusup boolean;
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
  -- the 1st at 12:00: drivers who drove last month and have not confirmed it (D-152), once a month
  monthack := live and extract(day from berlin) = 1 and h >= 12 and h < 12.25 and coalesce(ops ->> 'monthAck', '') <> to_char(berlin, 'YYYY-MM')
    and exists (select 1 from public.push_subscriptions);
  -- an open shift nobody took: its bonus goes up every 2 hours to the dispatcher's maximum (D-161), 10 to 22 h
  bonusup := live and h >= 10 and h < 22 and exists (
    select 1 from public.open_shifts o
     where o.closed_at is null and o.taken_by is null and o.bonus_step_cents > 0 and o.bonus_cents < o.bonus_max_cents
       and coalesce(o.bonus_raised_at, o.created_at) < now() - interval '2 hours'
       and (o.day > berlin::date or (o.day = berlin::date and o.from_min > now_min + 30)));
  if not (alarm or weekly or overload or wishrem or shiftrem or cashcheck or noshow or weekplan or monthack or bonusup) then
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
  if monthack then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('monthAck', to_char(berlin, 'YYYY-MM')))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('monthAck', to_char(berlin, 'YYYY-MM')), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/month-ack',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if bonusup then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/bonus-up',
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
