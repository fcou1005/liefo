-- Delivery photos (DECISIONS D-44) and limits against PIN guessing (D-45).
-- Everything here is for the service role only: RLS on, no policies, no grants to anon/authenticated.

-- Private bucket: nobody reads it directly, the function hands out signed URLs that expire.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('delivery-photos', 'delivery-photos', false, 400000, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table public.delivery_photos (
  path text primary key,
  driver_id text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index delivery_photos_created_at on public.delivery_photos (created_at);
alter table public.delivery_photos enable row level security;

create table public.login_attempts (
  id bigint generated always as identity primary key,
  ip text not null,
  at timestamptz not null default now()
);
create index login_attempts_ip_at on public.login_attempts (ip, at);
create index login_attempts_at on public.login_attempts (at);
alter table public.login_attempts enable row level security;

revoke all on public.delivery_photos, public.login_attempts from anon, authenticated;
grant all on public.delivery_photos, public.login_attempts to service_role;
