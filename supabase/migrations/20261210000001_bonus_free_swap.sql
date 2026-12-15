-- Bonus for open shifts, free today, swaps without approval, rising bonus, the day report without a call, unfilled and
-- split open shifts, the standard week, the need by hand, giving back a planned shift, buttons on the alarm phone, the
-- Sunday preview, the warning 2 hours before, asking in two waves, returns with approval, filling gaps from the
-- preview, open shifts in two waves, the least hours per week, the button log, asking one driver after the other, a
-- button link per alarm phone, the bonus on special days, asking one after the other by itself, the reminder of a shift
-- not looked at, asking about special days by itself, a bonus per special day, the alarm about a shift still not looked
-- at, the answers when asked alone, the limit of requests per driver and day, "Nochmal erinnern", the drivers' quiet
-- times, requests after the quiet time, notices that wait for the day, the proposal by button, "Bin dabei", the
-- invocation count, failed jobs, rain today, open shifts every week, the break rule, alarm phone hours, takes per
-- driver, shifts for reliable drivers only, the "Bin dabei" log, coming later, invocations per route, failing job
-- series, the rain bonus, the language of pushes, the reliability threshold, alarm phone weekdays, the pushes for the
-- break and the end of a shift, offering the start when a driver comes later, HTTP failure series, Turkish and Arabic,
-- drivers who like the rain, coming later in the record, an alarm phone on leave, the rest of a shift when a driver does
-- not come, more hours wanted, how the shift was (DECISIONS D-157,
-- D-159 to D-161, D-166 to D-168, D-170 to D-174, D-176 to D-179, D-181, D-183 to D-185, D-187, D-190, D-192 to D-194,
-- D-196, D-198 to D-200, D-202, D-204, D-207, D-211 to D-213, D-219, D-220, D-226, D-229, D-231, D-232, D-234 to
-- D-238, D-241, D-242, D-244, D-246, D-248, D-250, D-252, D-256 to D-259, D-263 to D-266, D-269, D-275, D-277 to D-279,
-- D-281, D-282, D-286, D-287, D-294, D-297, D-303, D-310).
--
-- open_shifts.bonus_cents: what the dispatcher adds on top of the tariff for taking the shift (D-157); it moves to
-- shift_wishes.bonus_cents when the shift is confirmed and from there into the day report.
-- driver_free: a driver says he can still work today until a time (D-159); only today counts.
-- plan_settings.auto_swap: Liefo approves a swap itself when no limit stands in the way (D-160).
-- open_shifts.bonus_step_cents / bonus_max_cents / bonus_raised_at: the bonus rises every 2 hours (D-161); liefo-watch
-- calls /cron/open-shifts when one is due.
-- open_shifts.split_from: the half of a long open shift nobody took, split by Liefo (D-168), and
-- plan_settings.auto_split to allow that; an open shift nobody took 30 minutes before its start is withdrawn with an
-- alarm (D-167), no column needed.
-- plan_template: the dispatcher's standard week (D-170), one shift per weekday and driver.
-- liefo_tick: also when the live day is from before today, after 4:05, so the server writes the day report without
-- waiting for the next call (D-166).
-- plan_settings.need_profile: drivers per hour and weekday set by hand, used instead of the standard profile while
-- three day reports are missing (D-171).
-- shift_wishes.assigned_at: a shift planned without a wish (D-162, D-170), which the driver may give back (D-172).
-- alarm_actions: one-time links behind the buttons of an alarm push (D-173), only their hash, for 2 hours; besides
-- asking drivers and offering the rest of a shift, planning the standard week (D-176), 5 € more for an open shift
-- (D-177), approving a return (D-179) and offering the week's gaps (D-181); with the button's title and what came of
-- it for the log in the console (D-185); every phone gets its own link, tied to the others by grp, so one tap uses the
-- button on all phones and used_by names the phone (D-190).
-- liefo_watch: Sunday 18:00 the preview of the coming days to the alarm phones (D-174); an open shift nobody took 2 hours
-- before its start (D-177, open_shifts.warned_at marks it); the second wave of a request to step in 5 minutes after
-- the first (D-178, kept in engine_state ops.callWave).
-- shift_wishes.return_asked_at: the third return of a month waits for the dispatcher (D-179).
-- open_shifts.wave_due_at / wave_skip: an open shift reaches the drivers with the fewest hours first and the others 30
-- minutes later (D-183); liefo-watch calls /cron/open-shifts when that is due.
-- driver_prefs.min_week_min: the least hours a week a driver wants (D-184).
-- open_shifts.ask_driver / ask_until / ask_queue: an open shift offered to one driver after the other, 20 minutes
-- each (D-187); liefo-watch calls /cron/open-shifts when a turn ran out.
-- plan_settings.special_bonus_cents: the bonus of shifts Liefo offers by itself on a special day (D-192), whole euros.
-- plan_settings.auto_ask: shifts Liefo offers by itself go to one driver after the other (D-193).
-- shift_wishes.seen_reminded_at: a confirmed shift not looked at for 12 hours gets one reminder (D-194); liefo-watch
-- calls /cron/shift-reminders for it, 9 to 21 h.
-- plan_settings.special_auto_ask: at 18:00 Liefo asks about a special day in 2 to 14 days whose wishes fall short (D-196).
-- plan_settings.special_bonus_days: a bonus per special day instead of the one for all (D-198), cents by day.
-- shift_wishes.unseen_alarm_at: still not looked at 6 hours after the reminder and starting within 24 hours, the alarm
-- phones hear of it once with the button "Neu ausschreiben" (D-199, alarm_actions kind unseen); liefo-watch calls
-- /cron/shift-reminders for it, 7 to 22 h.
-- ask_answers: what a driver asked alone for an open shift did (D-200), kept 60 days; who rarely answers is asked last.
-- plan_settings.ask_push_limit and ask_pushes: at most this many requests by push per driver and day (D-202), 4 unless
-- set, null for no limit; one row per driver and request, kept 2 days. alarm_actions kind remind: "Nochmal erinnern"
-- (D-204).
-- driver_prefs.quiet_from_min and quiet_days: no requests from that time until 8:00 and on those ISO weekdays (D-207).
-- open_shifts.quiet_skip / quiet_due_at: the drivers an open shift left out in their quiet time and when the first of
-- them is out of it, between 8 and 22 h (D-211); liefo-watch calls /cron/open-shifts when that is due.
-- plan_settings.alarm_calm: notices that can wait reach the alarm phones only from 9 to 20 h (D-212), on unless
-- switched off; they wait in engine_state ops.calmQueue and liefo-watch calls /cron/calm-flush from 9 h on.
-- alarm_actions kind propose: "Vorschlag bestätigen" on the alarm about open wishes for a special day (D-213).
-- driver_prefs.rest_until: "Heute keine Anfragen mehr" until that time (D-219); quiet_end_min: no requests before 8,
-- 9 or 10 in the morning (D-232). open_shifts.waitlist: who wanted it after it was taken, in order (D-220).
-- ops_push.role: 'urgent' phones hear only what cannot wait (D-226). open_takes: when open shifts were offered and
-- taken, with the bonus, 90 days (D-229). ask_pushes kept 31 days for the counts of 7 and 30 days (D-231, D-234).
-- plan_settings.rain_boost_pct: more drivers in hours with rain, 10/20/30 % (D-235).
-- shift_wishes.checked_in_at / checkin_alarm_at: "Bin dabei" on the reminder, and the alarm when neither that came nor
-- the driver is online 10 minutes before (D-236); liefo-watch calls /cron/shift-reminders for it.
-- fn_calls with liefo_count_calls(): invocations per day, written by the function in batches (D-237), 62 days.
-- liefo_job_health(): failed pg_cron runs and pg_net calls of 24 hours for the console (D-238), service_role only.
-- plan_settings.auto_bonus (D-241), repeat_open (D-244), break_after_min / break_min (D-246, the dispatcher's own
-- values). liefo-watch calls /cron/rain-check at 10:30 and 14:30 with the rain setting (D-242, alarm_actions kind rain).
-- ops_push.active_from / active_to: when a phone hears alarms (D-248). open_takes.driver_id: who took it (D-250).
-- open_shifts.reliable_only: only for drivers who rarely miss or call off (D-252).
-- shift_checkins: reminded and "Bin dabei" per driver and day, 60 days (D-256). shift_wishes.checkin_via (D-275) and
-- late_min ("Komme später", D-259; liefo-watch's no-show check waits for it). fn_calls.routes: per kind of route
-- (D-257). liefo_job_streaks(): jobs whose last 3 runs failed; liefo-watch calls /cron/job-alarm for a new series, and
-- liefo_retention keeps cron.job_run_details 7 days (D-258). plan_settings.rain_bonus_cents (D-263) and
-- reliable_share_pct (D-266). driver_lang: the language of a driver's pushes (D-264), also Turkish and Arabic (D-282).
-- ops_push.active_days (D-269). shift_wishes.break_reminded_at / end_reminded_at: the push for the break during the
-- shift (D-277) and the one after its end (D-278); liefo-watch calls /cron/shift-reminders for them.
-- plan_settings.late_open (D-279). liefo_job_streaks() reports a series once from its first failed run, and also
-- calls by pg_net failing 3 times in a row (D-281). driver_prefs.rain_ok (D-286). shift_checkins.late_min (D-287).
-- ops_push.mute_until: a phone on leave (D-294). plan_settings.noshow_open: the rest of a shift offered when the driver
-- does not come (D-297). driver_prefs.more_until: more hours wanted until that Sunday (D-303). shift_feedback: how the
-- shift was per driver and day, 90 days (D-310). plan_settings.law_rest_min: 10 h rest for restaurants (D-318).
-- shift_feedback.restaurant_id: which restaurant was slow (D-330).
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

-- the halves of a long open shift (D-168)
alter table public.open_shifts add column split_from bigint;
alter table public.plan_settings add column auto_split boolean not null default false;

-- the standard week (D-170): who works when on each weekday, planned with one click
create table public.plan_template (
  weekday smallint not null check (weekday between 1 and 7),
  driver_id text not null,
  from_min smallint not null check (from_min between 600 and 1410 and from_min % 30 = 0),
  to_min smallint not null check (to_min between 630 and 1440 and to_min % 30 = 0 and to_min - from_min >= 60),
  primary key (weekday, driver_id)
);
alter table public.plan_template enable row level security;

-- the need by hand (D-171): {"1": [drivers 11–22 h], …, "7": […]}
alter table public.plan_settings add column need_profile jsonb;

-- planned without a wish, may be given back (D-172)
alter table public.shift_wishes add column assigned_at timestamptz;

-- buttons on an alarm push (D-173): one tap, one action, within 2 hours
create table public.alarm_actions (
  token_hash text primary key,
  kind text not null check (kind in ('call', 'open', 'template', 'bonus', 'return', 'gaps', 'unseen', 'remind', 'propose', 'rain', 'leave_ok', 'leave_no', 'record_ok', 'record_no', 'dispute_stays', 'forget')),
  title text,
  payload jsonb not null default '{}'::jsonb,
  result text,
  grp text,
  phone text,
  used_by text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.alarm_actions enable row level security;
create index alarm_actions_grp on public.alarm_actions (grp);

-- the warning 2 hours before an open shift nobody took went out (D-177)
alter table public.open_shifts add column warned_at timestamptz;

-- a return beyond the free ones of the month, waiting for the dispatcher (D-179)
alter table public.shift_wishes add column return_asked_at timestamptz;

-- the second wave of an open shift (D-183): when, and whom it leaves out (asked in the first, or excluded)
alter table public.open_shifts
  add column wave_due_at timestamptz,
  add column wave_skip text[] not null default '{}';

-- the least hours a week a driver wants (D-184)
alter table public.driver_prefs add column min_week_min smallint check (min_week_min between 60 and 4200 and min_week_min % 60 = 0);

-- one driver after the other (D-187): who has it now, until when, who is next
alter table public.open_shifts
  add column ask_driver text,
  add column ask_until timestamptz,
  add column ask_queue text[] not null default '{}';

-- special days and asking by itself (D-192, D-193)
alter table public.plan_settings
  add column special_bonus_cents integer not null default 0 check (special_bonus_cents between 0 and 2000 and special_bonus_cents % 100 = 0),
  add column auto_ask boolean not null default false;

-- one reminder for a confirmed shift not looked at (D-194)
alter table public.shift_wishes add column seen_reminded_at timestamptz;

-- asking about special days by itself (D-196), a bonus per special day (D-198)
alter table public.plan_settings
  add column special_auto_ask boolean not null default false,
  add column special_bonus_days jsonb not null default '{}'::jsonb check (jsonb_typeof(special_bonus_days) = 'object');

-- the alarm phones heard a shift was still not looked at after the reminder (D-199)
alter table public.shift_wishes add column unseen_alarm_at timestamptz;

-- what a driver asked alone for an open shift did (D-200)
create table public.ask_answers (
  id bigint generated always as identity primary key,
  driver_id text not null,
  open_shift_id bigint not null,
  answer text not null check (answer in ('took', 'declined', 'timeout')),
  at timestamptz not null default now()
);
alter table public.ask_answers enable row level security;
create index ask_answers_at on public.ask_answers (at);

-- at most this many requests by push per driver and day (D-202)
alter table public.plan_settings add column ask_push_limit integer default 4 check (ask_push_limit is null or ask_push_limit between 1 and 20);
-- the drivers' quiet times (D-207)
alter table public.driver_prefs
  add column quiet_from_min integer check (quiet_from_min is null or (quiet_from_min between 1080 and 1380 and quiet_from_min % 30 = 0)),
  add column quiet_days smallint[] not null default '{}' check (quiet_days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(quiet_days) <= 6);
-- requests held back in the quiet time, sent later (D-211); notices that wait for the day (D-212)
alter table public.open_shifts
  add column quiet_skip text[] not null default '{}',
  add column quiet_due_at timestamptz;
alter table public.plan_settings add column alarm_calm boolean not null default true;
-- rest for today and the morning's end (D-219, D-232), the waiting list (D-220), phone roles (D-226), rain (D-235)
alter table public.driver_prefs
  add column rest_until timestamptz,
  add column quiet_end_min integer check (quiet_end_min is null or quiet_end_min in (480, 540, 600));
alter table public.open_shifts add column waitlist text[] not null default '{}';
alter table public.ops_push add column role text not null default 'all' check (role in ('all', 'urgent'));
alter table public.plan_settings add column rain_boost_pct smallint check (rain_boost_pct is null or rain_boost_pct in (10, 20, 30));
-- open shifts taken, for how fast and with which bonus (D-229, D-230)
create table public.open_takes (
  id bigint generated always as identity primary key,
  day date not null,
  offered_at timestamptz not null,
  taken_at timestamptz not null,
  bonus_cents integer not null default 0 check (bonus_cents >= 0),
  driver_id text
);
alter table public.open_takes enable row level security;
create index open_takes_taken_at on public.open_takes (taken_at);
create table public.ask_pushes (
  id bigint generated always as identity primary key,
  driver_id text not null,
  at timestamptz not null default now()
);
alter table public.ask_pushes enable row level security;
create index ask_pushes_at on public.ask_pushes (at);
-- "Bin dabei" (D-236)
alter table public.shift_wishes add column checked_in_at timestamptz, add column checkin_alarm_at timestamptz;
-- the bonus from experience (D-241), open shifts every week (D-244), the break rule (D-246)
alter table public.plan_settings
  add column auto_bonus boolean not null default false,
  add column repeat_open jsonb not null default '[]'::jsonb check (jsonb_typeof(repeat_open) = 'array' and jsonb_array_length(repeat_open) <= 7),
  add column break_after_min smallint check (break_after_min is null or (break_after_min between 120 and 720 and break_after_min % 30 = 0)),
  add column break_min smallint check (break_min is null or break_min in (15, 30, 45, 60)),
  add constraint plan_settings_break_both check ((break_after_min is null) = (break_min is null));
-- when a phone hears alarms (D-248), minutes after midnight in half hours; both empty for always
alter table public.ops_push
  add column active_from smallint check (active_from is null or (active_from between 0 and 1440 and active_from % 30 = 0)),
  add column active_to smallint check (active_to is null or (active_to between 0 and 1440 and active_to % 30 = 0)),
  add constraint ops_push_active_both check ((active_from is null) = (active_to is null) and (active_from is null or active_from <> active_to));
-- only for reliable drivers (D-252)
alter table public.open_shifts add column reliable_only boolean not null default false;
-- how a driver said "Bin dabei" (D-275) and "Komme später" (D-259)
alter table public.shift_wishes
  add column checkin_via text check (checkin_via is null or checkin_via in ('button', 'gps', 'online', 'late')),
  add column late_min smallint check (late_min is null or late_min in (10, 15, 20, 30)),
  -- the pushes for the break (D-277) and after the end (D-278)
  add column break_reminded_at timestamptz,
  add column end_reminded_at timestamptz;
-- reminded and checked in, per driver and day (D-256), with the minutes he said he comes later (D-287)
create table public.shift_checkins (
  driver_id text not null,
  day date not null,
  checked_in boolean not null default false,
  late_min smallint check (late_min is null or late_min in (10, 15, 20, 30)),
  primary key (driver_id, day)
);
alter table public.shift_checkins enable row level security;
-- the language of a driver's pushes (D-264)
create table public.driver_lang (
  driver_id text primary key,
  lang text not null check (lang in ('de', 'en', 'tr', 'ar')),
  updated_at timestamptz not null default now()
);
alter table public.driver_lang enable row level security;
-- the rain bonus (D-263), the threshold for reliable drivers (D-266)
alter table public.plan_settings
  add column rain_bonus_cents smallint not null default 0 check (rain_bonus_cents between 0 and 2000 and rain_bonus_cents % 100 = 0),
  add column reliable_share_pct smallint not null default 20 check (reliable_share_pct in (10, 20, 30)),
  -- "Komme später" from 20 minutes offers the start of the shift (D-279)
  add column late_open boolean not null default false;
-- likes to drive in the rain (D-286)
alter table public.driver_prefs add column rain_ok boolean not null default false;
-- the weekdays a phone hears alarms (D-269); null for every day
alter table public.ops_push add column active_days smallint[] check (active_days is null or (cardinality(active_days) between 1 and 6 and active_days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]));
-- silent until (D-294)
alter table public.ops_push add column mute_until timestamptz;
-- not come: the rest offered by itself (D-297)
alter table public.plan_settings add column noshow_open boolean not null default false;
-- more hours wanted until (D-303)
alter table public.driver_prefs add column more_until date;
-- how the shift was (D-310): one per driver and day, a reason only when not good
create table public.shift_feedback (
  driver_id text not null,
  day date not null,
  good boolean not null,
  reason text check (reason is null or reason in ('wait', 'slow_restaurant', 'long_ways', 'weather', 'other')),
  at timestamptz not null default now(),
  primary key (driver_id, day),
  check (not good or reason is null)
);
alter table public.shift_feedback enable row level security;
-- the least rest by law (D-318): 11 h, or 10 h under § 5 (2) ArbZG for restaurants
alter table public.plan_settings add column law_rest_min smallint not null default 660 check (law_rest_min in (600, 660));
-- which restaurant was slow (D-330); only with that reason
alter table public.shift_feedback add column restaurant_id text check (restaurant_id is null or char_length(restaurant_id) between 1 and 80);

-- invocations per day (D-237): the function adds them in batches and gets the month's total back
create table public.fn_calls (
  day date primary key,
  n bigint not null default 0 check (n >= 0),
  -- per kind of route (D-257): console, driver, api, cron, tick, other
  routes jsonb not null default '{}'::jsonb check (jsonb_typeof(routes) = 'object')
);
alter table public.fn_calls enable row level security;
create or replace function public.liefo_count_calls(p_day date, p_n integer, p_routes jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  total bigint;
  r jsonb := case when jsonb_typeof(p_routes) = 'object' then p_routes else '{}'::jsonb end;
begin
  insert into public.fn_calls (day, n) values (p_day, 0) on conflict (day) do nothing;
  -- adds the counts per route key by key
  update public.fn_calls f
     set n = f.n + greatest(p_n, 0),
         routes = (select coalesce(jsonb_object_agg(k, coalesce((f.routes ->> k)::bigint, 0) + coalesce((r ->> k)::bigint, 0)), '{}'::jsonb)
                     from (select jsonb_object_keys(f.routes) as k union select jsonb_object_keys(r)) keys)
   where f.day = p_day;
  select coalesce(sum(n), 0) into total from public.fn_calls
   where day >= date_trunc('month', p_day)::date and day < (date_trunc('month', p_day) + interval '1 month')::date;
  return total;
end;
$$;
revoke execute on function public.liefo_count_calls(date, integer, jsonb) from public, anon, authenticated;
grant execute on function public.liefo_count_calls(date, integer, jsonb) to service_role;

-- jobs whose last 3 finished runs failed (D-258), with the last message; the id is the series' first failed run, so a
-- series is reported once however long it lasts (D-281). Calls by pg_net count as the job "pg_net" when the last 3
-- answers failed (no answer, 5xx). liefo-watch asks every minute
create or replace function public.liefo_job_streaks()
returns table (job text, run_id bigint, message text)
language sql
stable
security definer
set search_path = ''
as $$
  select j.jobname::text,
         (select min(f.runid) from cron.job_run_details f
           where f.jobid = j.jobid and f.status = 'failed'
             and f.start_time > coalesce((select max(o.start_time) from cron.job_run_details o where o.jobid = j.jobid and o.status = 'succeeded'), '-infinity'::timestamptz)),
         left(coalesce(last.return_message, ''), 200)
    from cron.job j
    cross join lateral (
      select d.runid, d.return_message from cron.job_run_details d
       where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
       order by d.start_time desc limit 1) last
   where (select count(*) from (
            select d.status from cron.job_run_details d
             where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
             order by d.start_time desc limit 3) x
          where x.status = 'failed') = 3
  union all
  select 'pg_net',
         (select min(f.id) from net._http_response f
           where f.id > coalesce((select max(o.id) from net._http_response o where o.status_code between 100 and 499 and o.error_msg is null and not coalesce(o.timed_out, false)), 0)),
         left(coalesce(last.error_msg, 'HTTP ' || last.status_code::text), 200)
    from (select r.status_code, r.error_msg from net._http_response r order by r.id desc limit 1) last
   where (select count(*) from (select r.status_code, r.error_msg, r.timed_out from net._http_response r order by r.id desc limit 3) x
          where x.status_code is null or x.status_code >= 500 or x.error_msg is not null or coalesce(x.timed_out, false)) = 3;
$$;
revoke execute on function public.liefo_job_streaks() from public, anon, authenticated;
grant execute on function public.liefo_job_streaks() to service_role;

-- failed background jobs of 24 hours (D-238): pg_cron runs and calls by pg_net, at most 20 each, messages shortened
create or replace function public.liefo_job_health()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'cron', coalesce((
      select jsonb_agg(x) from (
        select j.jobname as job, d.start_time as at, left(coalesce(d.return_message, ''), 200) as message
          from cron.job_run_details d join cron.job j on j.jobid = d.jobid
         where d.status = 'failed' and d.start_time > now() - interval '24 hours'
         order by d.start_time desc limit 20) x), '[]'::jsonb),
    'http', coalesce((
      select jsonb_agg(y) from (
        select r.created as at, r.status_code as status, left(coalesce(r.error_msg, case when r.timed_out then 'timeout' end), 200) as error
          from net._http_response r
         where r.created > now() - interval '24 hours' and (r.status_code >= 400 or r.error_msg is not null or r.timed_out)
         order by r.created desc limit 20) y), '[]'::jsonb));
end;
$$;
revoke execute on function public.liefo_job_health() from public, anon, authenticated;
grant execute on function public.liefo_job_health() to service_role;

-- the daily retention job also forgets yesterday's "free today", old alarm buttons, answers older than 60 days,
-- requests by push older than 31 days, taken open shifts older than 90 days, invocation counts older than 62 days,
-- the "Bin dabei" log after 60 days and pg_cron's run history after 7 days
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
  delete from public.alarm_actions where expires_at < now() - interval '1 day';
  delete from public.ask_answers where at < now() - interval '60 days';
  delete from public.ask_pushes where at < now() - interval '31 days';
  delete from public.open_takes where taken_at < now() - interval '90 days';
  delete from public.fn_calls where day < (now() at time zone 'Europe/Berlin')::date - 62;
  delete from public.shift_checkins where day < (now() at time zone 'Europe/Berlin')::date - 60;
  delete from public.shift_feedback where day < (now() at time zone 'Europe/Berlin')::date - 90;
  -- pg_cron keeps every run; a week is enough for the console and the series check (D-258)
  delete from cron.job_run_details where end_time < now() - interval '7 days';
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

-- liefo-watch as in open_shifts_seen, plus open shifts: rising bonus (D-161), unfilled (D-167), split (D-168), warned 2
-- hours before (D-177), its second wave (D-183), the next driver asked (D-187), the drivers out of their quiet time
-- (D-211), the Sunday preview (D-174), the second wave of a request to step in (D-178), the notices that waited for
-- the day (D-212), the alarm without "Bin dabei" (D-236), the rain check (D-242) and a failing job series (D-258)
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
  openshifts boolean;
  preview boolean;
  callwave boolean;
  calmflush boolean;
  raincheck boolean;
  jobfail boolean;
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
  -- 30 minutes before a confirmed shift: a reminder to the driver (D-122); 9 to 21 h, a confirmed shift not looked at
  -- for 12 hours (D-194); 7 to 22 h, still not looked at 6 hours after that and starting within 24 hours (D-199)
  shiftrem := live and (exists (
    select 1 from public.shift_wishes w
     where w.day = berlin::date and w.confirmed_from is not null and w.reminded_at is null and w.cancelled_at is null
       and w.confirmed_from between now_min and now_min + 30)
    or (h >= 9 and h < 21 and exists (
    select 1 from public.shift_wishes w
     where w.day >= berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.seen_at is null
       and w.seen_reminded_at is null and w.confirmed_at < now() - interval '12 hours'
       and (w.day > berlin::date or w.confirmed_from > now_min)))
    or (phones and h >= 7 and h < 22 and exists (
    select 1 from public.shift_wishes w
     where w.day >= berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.seen_at is null
       and w.seen_reminded_at < now() - interval '6 hours' and w.unseen_alarm_at is null
       and w.day + make_interval(mins => w.confirmed_from) between berlin and berlin + interval '24 hours'))
    -- reminded, but neither "Bin dabei" nor online 10 minutes before the start (D-236)
    or (phones and exists (
    select 1 from public.shift_wishes w
     where w.day = berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.reminded_at is not null
       and w.checked_in_at is null and w.checkin_alarm_at is null and w.confirmed_from > now_min and w.confirmed_from <= now_min + 10))
    -- on shift without the break 2 hours before the dispatcher's rule applies, none running (D-277)
    or exists (
    select 1 from public.shift_wishes w
      join public.drivers d on d.id = w.driver_id
      join public.plan_settings s on s.id = 1
     where w.day = berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.break_reminded_at is null
       and s.break_after_min is not null and s.break_min is not null and w.confirmed_to - w.confirmed_from >= s.break_after_min
       and now_min >= w.confirmed_from + coalesce(w.late_min, 0) + greatest(s.break_after_min - 120, 120) and now_min < w.confirmed_to - 30
       and d.status <> 'offline' and coalesce((d.data ->> 'manual')::boolean, false)
       and not (d.data -> 'breaks' ->> 'shiftId' = d.data ->> 'currentShiftId' and d.data -> 'breaks' ->> 'startedAt' is not null)
       and (case when d.data -> 'breaks' ->> 'shiftId' = d.data ->> 'currentShiftId' then coalesce((d.data -> 'breaks' ->> 'takenSec')::numeric, 0) else 0 end) < s.break_min * 60)
    -- still on shift 15 minutes after its end, without a tour (D-278)
    or exists (
    select 1 from public.shift_wishes w join public.drivers d on d.id = w.driver_id
     where w.day = berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.end_reminded_at is null
       and now_min >= w.confirmed_to + 15 and now_min < w.confirmed_to + 180
       and d.status in ('idle', 'returning') and coalesce((d.data ->> 'manual')::boolean, false) and d.data ->> 'routePlanId' is null));
  -- 23:45: cash for orders paid on delivery that nobody handed over yet (D-127), once a day
  cashcheck := live and h >= 23.75 and phones and coalesce(ops ->> 'cashCheck', '') <> day
    and exists (select 1 from public.orders o where o.status = 'delivered' and o.data ->> 'paid' = 'false');
  -- 15 to 60 minutes after a confirmed start, the driver is still off duty (D-131)
  -- later by what the driver said (D-259)
  noshow := live and exists (
    select 1 from public.shift_wishes w join public.drivers d on d.id = w.driver_id
     where w.day = berlin::date and w.confirmed_from is not null and w.cancelled_at is null and w.noshow_at is null
       and w.confirmed_from + coalesce(w.late_min, 0) between now_min - 60 and now_min - 15 and d.status = 'offline');
  -- Monday 9:00: the week's confirmed shifts to each driver (D-135), once a week
  weekplan := live and extract(isodow from berlin) = 1 and h >= 9 and h < 9.25 and coalesce(ops ->> 'weekPlan', '') <> wk
    and exists (select 1 from public.shift_wishes w where w.confirmed_from is not null and w.cancelled_at is null and w.day between berlin::date and berlin::date + 6);
  -- the 1st at 12:00: drivers who drove last month and have not confirmed it (D-152), once a month
  monthack := live and extract(day from berlin) = 1 and h >= 12 and h < 12.25 and coalesce(ops ->> 'monthAck', '') <> to_char(berlin, 'YYYY-MM')
    and exists (select 1 from public.push_subscriptions);
  -- an open shift nobody took: its bonus goes up every 2 hours to the dispatcher's maximum (D-161), 10 to 22 h;
  -- 30 minutes before its start it is withdrawn with an alarm (D-167); a long one is split after 4 hours (D-168)
  openshifts := live and exists (
    select 1 from public.open_shifts o
     where o.closed_at is null and o.taken_by is null
       and ((h >= 10 and h < 22 and o.bonus_step_cents > 0 and o.bonus_cents < o.bonus_max_cents
             and coalesce(o.bonus_raised_at, o.created_at) < now() - interval '2 hours'
             and (o.day > berlin::date or (o.day = berlin::date and o.from_min > now_min + 30)))
         or (o.day = berlin::date and o.from_min <= now_min + 30)
         or (o.day = berlin::date and o.warned_at is null and o.from_min <= now_min + 120 and o.created_at < now() - interval '30 minutes')
         or (o.wave_due_at is not null and o.wave_due_at < now())
         or (o.ask_driver is not null and o.ask_until < now())
         or (o.quiet_due_at is not null and o.quiet_due_at < now())
         or (h >= 10 and h < 22 and o.split_from is null and o.to_min - o.from_min >= 300 and o.created_at < now() - interval '4 hours'
             and (o.day > berlin::date or (o.day = berlin::date and o.from_min > now_min + 60))
             and exists (select 1 from public.plan_settings s where s.id = 1 and s.auto_split))));
  -- Sunday 18:00: the coming days' gaps and what the standard week would fill, to the alarm phones (D-174), once a week
  preview := live and extract(isodow from berlin) = 7 and h >= 18 and h < 18.25 and phones and coalesce(ops ->> 'weekPreview', '') <> wk;
  -- 5 minutes after the drivers with the fewest hours were asked to step in, the others (D-178)
  callwave := jsonb_typeof(ops -> 'callWave') = 'object' and jsonb_typeof(ops -> 'callWave' -> 'at') = 'number'
    and (ops -> 'callWave' ->> 'at')::bigint < now_ms - 5 * 60000;
  -- 9 to 20 h: the notices that waited (D-212)
  calmflush := h >= 9 and h < 20 and phones and jsonb_typeof(ops -> 'calmQueue') = 'array' and jsonb_array_length(ops -> 'calmQueue') > 0;
  -- 10:30 and 14:30 with the rain setting: a fresh forecast against today's shifts (D-242), each slot once
  raincheck := live and phones and ((h >= 10.5 and h < 11.5) or (h >= 14.5 and h < 15.5))
    and coalesce(ops ->> 'rainCheck', '') <> (day || case when h >= 14.5 then ' 14' else ' 10' end)
    and exists (select 1 from public.plan_settings s where s.id = 1 and s.rain_boost_pct is not null);
  -- a job failed 3 times in a row and the alarm phones have not heard of this series (D-258)
  jobfail := phones and exists (select 1 from public.liefo_job_streaks() s where coalesce(ops -> 'jobAlarm' ->> s.job, '') <> s.run_id::text);
  if not (alarm or weekly or overload or wishrem or shiftrem or cashcheck or noshow or weekplan or monthack or openshifts or preview or callwave or calmflush or raincheck or jobfail) then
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
  if preview then
    insert into public.engine_state (id, data) values ('ops', jsonb_build_object('weekPreview', wk))
    on conflict (id) do update set data = public.engine_state.data || jsonb_build_object('weekPreview', wk), updated_at = now();
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/week-preview',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if callwave then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/call-wave',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if calmflush then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/calm-flush',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if jobfail then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/job-alarm',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if raincheck then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/rain-check',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Token', tok),
      timeout_milliseconds := 15000
    );
  end if;
  if openshifts then
    perform net.http_post(
      url := 'https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/cron/open-shifts',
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

-- liefo-tick as in server_console, plus the new day without a call (D-166)
create or replace function public.liefo_tick()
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
  today_ms bigint := (extract(epoch from (date_trunc('day', berlin) at time zone 'Europe/Berlin')) * 1000)::bigint;
  newday boolean;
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
  -- the live day is from before today: after 4:05 the server closes it with its report and begins today (D-166)
  newday := m >= 245 and coalesce((st.data -> 'live' ->> 'epochMs')::bigint, today_ms) < today_ms;
  work := calls
    or newday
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
