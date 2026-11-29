-- D-70 Pairing codes: a registered console creates a one-time code, a new browser redeems it with the
-- SHA-256 of its own token. Only the code's hash is stored.
create table public.console_pairing (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.console_pairing enable row level security;
revoke all on public.console_pairing from anon, authenticated;
grant select, insert, update, delete on public.console_pairing to service_role;

-- D-71 Fixed keys for real integrations survive a new live day; session keys are replaced every day.
alter table public.api_keys add column kind text not null default 'session' check (kind in ('session', 'integration'));
create index api_keys_kind_idx on public.api_keys (kind, restaurant_id);

-- D-72 Day reports: aggregates per day and restaurant, no personal data.
create table public.daily_reports (
  day date primary key,
  data jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.daily_reports enable row level security;
revoke all on public.daily_reports from anon, authenticated;
grant select, insert, update, delete on public.daily_reports to service_role;

-- D-73 Retention, also on days without an open console. Engine tables are replaced every live day, so
-- personal data older than 30 days only exists if a session never ended; it is reduced then.
create function public.liefo_retention()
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
revoke all on function public.liefo_retention() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('liefo-retention', '30 3 * * *', 'select public.liefo_retention()');
