-- Run once in the Supabase SQL editor. Used by POST /api/partner/properties (service-role key only; no public access).
create table if not exists public.partner_properties (
  id            uuid primary key,
  created_at    timestamptz not null default now(),
  status        text not null default 'received' check (status in ('received','in_review','approved','rejected')),
  property_name text not null,
  city          text not null,
  address       text not null,
  contact_name  text not null,
  contact_email text not null,
  contact_phone text not null,
  gstin         text,
  rooms         jsonb not null default '[]'::jsonb
);
alter table public.partner_properties enable row level security;   -- no policies: only the service role can read/write
insert into storage.buckets (id, name, public) values ('partner-panoramas', 'partner-panoramas', false) on conflict (id) do nothing;
