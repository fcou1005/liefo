-- Bonus for open shifts, free today, swaps without approval (DECISIONS D-157, D-159, D-160).
--
-- open_shifts.bonus_cents: what the dispatcher adds on top of the tariff for taking the shift (D-157); it moves to
-- shift_wishes.bonus_cents when the shift is confirmed and from there into the day report.
-- driver_free: a driver says he can still work today until a time (D-159); only today counts.
-- plan_settings.auto_swap: Liefo approves a swap itself when no limit stands in the way (D-160).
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
