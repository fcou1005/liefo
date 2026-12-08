-- Shift wishes (DECISIONS D-120): when a driver can work in the next seven days, entered in the driver app.
-- Minutes after midnight Berlin, half-hour steps. Only the Edge Function reads and writes (RLS without
-- policies, as everywhere); the console shows them next to the expected need. Past days go with the daily
-- retention job.
create table public.shift_wishes (
  driver_id text not null,
  day date not null,
  from_min smallint not null check (from_min between 600 and 1440 and from_min % 30 = 0),
  to_min smallint not null check (to_min between 600 and 1440 and to_min % 30 = 0 and to_min >= from_min + 60),
  updated_at timestamptz not null default now(),
  primary key (driver_id, day)
);
alter table public.shift_wishes enable row level security;
create index shift_wishes_day_idx on public.shift_wishes (day);

-- the daily retention job also forgets past wishes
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
