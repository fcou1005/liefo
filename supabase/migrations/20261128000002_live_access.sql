-- Live API keys, webhook receiver and explicit grants (DECISIONS D-36, D-37).

-- Live API keys per restaurant. The console creates them when a live session starts and shows them once;
-- only the SHA-256 is stored. Demo keys (demo_<slug>) are not valid in live mode (api/openapi.yaml).
create table public.api_keys (
  key_hash text primary key,
  restaurant_id text not null,
  created_at timestamptz not null default now()
);
alter table public.api_keys enable row level security;
create index api_keys_restaurant_idx on public.api_keys (restaurant_id);

-- Built-in webhook receiver: the default webhook_url of every restaurant in live mode. Stores what
-- arrived and whether the X-Liefo-Signature was valid, so the console can show real deliveries.
create table public.webhook_inbox (
  id bigint generated always as identity primary key,
  restaurant_id text not null,
  delivery_id text,
  event text,
  signature_valid boolean not null,
  body jsonb,
  received_at timestamptz not null default now()
);
alter table public.webhook_inbox enable row level security;
create index webhook_inbox_received_idx on public.webhook_inbox (received_at desc);

-- Browser roles get no table privileges besides the keep-alive target (RLS stays on as a second layer).
-- The Edge Function works with the service role.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.keepalive to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
