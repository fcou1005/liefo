-- Customer notifications (DECISIONS D-50) and fair queueing per restaurant (D-52).
create table public.customer_push (
  endpoint text primary key,
  order_id text not null,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);
create index customer_push_order on public.customer_push (order_id);
alter table public.customer_push enable row level security;
revoke all on public.customer_push from anon, authenticated;
grant all on public.customer_push to service_role;

-- open calls per restaurant are counted on every API request
create index rpc_queue_open_restaurant on public.rpc_queue ((payload ->> 'restaurantId')) where response is null;
