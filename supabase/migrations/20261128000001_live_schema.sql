-- Liefo live mode (M7): the same entities as the in-memory store (PLAN.md §2).
-- Each row keeps the full engine entity in `data`; frequently filtered fields are generated
-- columns (DECISIONS D-34). Every table has RLS enabled and no policy: only Edge Functions
-- (service role) touch domain data. The publishable key in the browser sees only `keepalive`.
do $$
declare
  t record;
  c text;
  cols text;
begin
  for t in
    select * from (values
      ('logistics_companies', '{}'::jsonb),
      ('restaurants', '{"api_key_hash":"apiKeyHash"}'),
      ('customers', '{}'),
      ('orders', '{"status":"status","restaurant_id":"restaurantId","tracking_token":"trackingToken","external_id":"externalId"}'),
      ('order_items', '{"order_id":"orderId"}'),
      ('order_events', '{"order_id":"orderId"}'),
      ('drivers', '{"status":"status","pin":"pin"}'),
      ('vehicles', '{}'),
      ('shifts', '{"driver_id":"driverId"}'),
      ('driver_locations', '{"driver_id":"driverId"}'),
      ('offers', '{"driver_id":"driverId","response":"response"}'),
      ('bundles', '{}'),
      ('route_plans', '{"driver_id":"driverId","status":"status"}'),
      ('route_stops', '{"route_plan_id":"routePlanId","order_id":"orderId"}'),
      ('assignments', '{"order_id":"orderId","driver_id":"driverId","status":"status"}'),
      ('dispatch_decisions', '{}'),
      ('kpi_snapshots', '{}'),
      ('idempotency_keys', '{"restaurant_id":"restaurantId"}'),
      ('webhook_deliveries', '{"restaurant_id":"restaurantId","status":"status"}')
    ) as v(name, gen)
  loop
    cols := '';
    for c in select jsonb_object_keys(t.gen) loop
      cols := cols || format(', %I text generated always as (data->>%L) stored', c, t.gen->>c);
    end loop;
    execute format(
      'create table public.%I (id text primary key, company_id text not null default %L, data jsonb not null%s, updated_at timestamptz not null default now())',
      t.name, 'co_liefo', cols);
    execute format('alter table public.%I enable row level security', t.name);
    execute format('create index %I on public.%I (company_id)', t.name || '_company_idx', t.name);
    for c in select jsonb_object_keys(t.gen) loop
      execute format('create index %I on public.%I (%I)', t.name || '_' || c || '_idx', t.name, c);
    end loop;
  end loop;
end $$;

-- Engine state of the dispatcher console besides the store (event queue, clock, config).
create table public.engine_state (id text primary key default 'main', data jsonb not null, updated_at timestamptz not null default now());
alter table public.engine_state enable row level security;

-- Order API calls and driver actions waiting for the console, which is the single writer of the
-- domain state (DECISIONS D-35).
create table public.rpc_queue (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('api', 'driver')),
  payload jsonb not null,
  response jsonb,
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
alter table public.rpc_queue enable row level security;
create index rpc_queue_open_idx on public.rpc_queue (id) where response is null;

-- Driver app sessions on real phones; only the SHA-256 of the token is stored.
create table public.driver_sessions (
  token_hash text primary key,
  driver_id text not null,
  topic text not null,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
alter table public.driver_sessions enable row level security;

create table public.push_subscriptions (
  endpoint text primary key,
  driver_id text not null,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create index push_subscriptions_driver_idx on public.push_subscriptions (driver_id);

-- Offers already announced by Web Push, so each offer pushes once.
create table public.push_sent (offer_id text primary key, sent_at timestamptz not null default now());
alter table public.push_sent enable row level security;

-- Read target of the GitHub keep-alive job (free projects pause after a week without activity).
create table public.keepalive (id int primary key, note text not null);
alter table public.keepalive enable row level security;
create policy keepalive_read on public.keepalive for select to anon, authenticated using (true);
insert into public.keepalive (id, note) values (1, 'Liefo keep-alive target');
