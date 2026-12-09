-- Open shifts, seen confirmations, timesheet acknowledgements and plan rules (DECISIONS D-146 to D-150).
--
-- open_shifts: a shift the dispatcher offers to every driver without one that day (D-146). Without approval the
-- first driver to take it gets it; with approval taken_by waits for the dispatcher. approved_at: it became a
-- confirmed shift; closed_at: filled or withdrawn.
-- shift_wishes.seen_at: the driver tapped "Gesehen" on the confirmed shift (D-147); cleared on every new
-- confirmation.
-- timesheet_acks: a driver confirmed or disputed his month (D-149), with the pay and minutes the day reports
-- showed then, so a later change is visible.
-- plan_settings: the dispatcher's own limits for the length of a shift and the rest between two (D-150), one row;
-- Liefo knows no legal values.
-- Only the Edge Function reads and writes (RLS without policies, as everywhere).
create table public.open_shifts (
  id bigint generated always as identity primary key,
  day date not null,
  from_min smallint not null check (from_min between 600 and 1440 and from_min % 30 = 0),
  to_min smallint not null check (to_min between 600 and 1440 and to_min % 30 = 0 and to_min >= from_min + 60),
  needs_approval boolean not null default false,
  taken_by text,
  taken_at timestamptz,
  approved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((taken_by is null) = (taken_at is null)),
  check (approved_at is null or taken_by is not null)
);
alter table public.open_shifts enable row level security;
create index open_shifts_day_idx on public.open_shifts (day);

alter table public.shift_wishes add column seen_at timestamptz;

create table public.timesheet_acks (
  driver_id text not null,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text not null check (status in ('ok', 'disputed')),
  reason text check (reason is null or char_length(reason) between 3 and 300),
  pay_cents integer not null,
  driven_min integer not null,
  created_at timestamptz not null default now(),
  primary key (driver_id, month),
  check (status = 'ok' or reason is not null)
);
alter table public.timesheet_acks enable row level security;

create table public.plan_settings (
  id smallint primary key default 1 check (id = 1),
  max_shift_min smallint check (max_shift_min between 60 and 1440 and max_shift_min % 30 = 0),
  min_rest_min smallint check (min_rest_min between 60 and 1440 and min_rest_min % 30 = 0),
  updated_at timestamptz not null default now()
);
alter table public.plan_settings enable row level security;

-- the daily retention job also forgets open shifts after their day and acknowledgements after 13 months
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
