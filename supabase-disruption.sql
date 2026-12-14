-- Tripzy disruption recovery: run once in the Supabase SQL editor (safe to re-run).
-- The app works without it (values are mirrored in itinerary_json.disruption) but REALTIME, the new statuses and the ADMIN-CONSENT guard need this.

-- 1. columns -----------------------------------------------------------------------------------------------------------------------------
alter table public.trip_bookings
  add column if not exists replacement_option      jsonb,
  add column if not exists live_lat                double precision,
  add column if not exists live_lng                double precision,
  add column if not exists fare_delta_inr          numeric,
  add column if not exists rebooking_payment       jsonb,      -- Razorpay Test Mode ids: order_id, payment_id, amount
  add column if not exists rebooking_requested_at  timestamptz,
  add column if not exists replacement_ticket      jsonb,      -- set by ops: pnr, carrier, departure, pdf_url, sync[]
  add column if not exists refund_requested_at     timestamptz,
  add column if not exists refund_paid_amount      numeric,
  add column if not exists refund_fee              numeric,
  add column if not exists refund_est_net          numeric,
  add column if not exists refund_approved_amount  numeric,
  add column if not exists refund_reference_id     text,
  add column if not exists refund_admin_note       text,
  add column if not exists disruption_log          jsonb not null default '[]'::jsonb;

-- 2. statuses ----------------------------------------------------------------------------------------------------------------------------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.trip_bookings'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%status%' loop
    execute format('alter table public.trip_bookings drop constraint %I', c);
  end loop;
end $$;
alter table public.trip_bookings add constraint trip_bookings_status_check check (status in (
  'pending_payment','verifying_availability','awaiting_payment','payment_verifying','confirmed','cab_assigned','delayed','cancelled','completed',
  'rebooking_requested','rebooked','refund_requested','refund_approved','refund_rejected'));

-- 3. realtime ----------------------------------------------------------------------------------------------------------------------------
alter table public.trip_bookings replica identity full;     -- UPDATE events then carry the old row too
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trip_bookings') then
    alter publication supabase_realtime add table public.trip_bookings;
  end if;
end $$;

-- 4. admin consent -----------------------------------------------------------------------------------------------------------------------
-- A traveler (public key) may ASK (rebooking_requested, refund_requested) but only a signed-in admin listed in admin_users may
-- rebook, approve or reject, set the approved amount / reference / note, or write the replacement ticket.
create or replace function public.is_tripzy_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_users where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
create or replace function public.trip_bookings_disruption_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_tripzy_admin() then return new; end if;
  if new.status is distinct from old.status and new.status in ('rebooked','refund_approved','refund_rejected') then
    raise exception 'Only Tripzy admin can set status %', new.status using errcode = '42501';
  end if;
  if new.status is distinct from old.status and new.status in ('rebooking_requested','refund_requested') and old.status not in ('delayed','cancelled','refund_rejected') then
    raise exception 'A % request needs a delayed or cancelled booking', new.status using errcode = '42501';
  end if;
  if new.refund_approved_amount is distinct from old.refund_approved_amount or new.refund_reference_id is distinct from old.refund_reference_id
     or new.refund_admin_note is distinct from old.refund_admin_note or new.replacement_ticket is distinct from old.replacement_ticket then
    raise exception 'Only Tripzy admin can change refund approvals or the replacement ticket' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trip_bookings_disruption_guard on public.trip_bookings;
create trigger trip_bookings_disruption_guard before update on public.trip_bookings for each row execute function public.trip_bookings_disruption_guard();

-- 5. disruption_events: an append-only log of every status change, also streamed over Realtime --------------------------------------------
create table if not exists public.disruption_events (
  id bigint generated always as identity primary key,
  booking_code text not null,
  old_status text,
  new_status text,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists disruption_events_code_idx on public.disruption_events (booking_code, created_at desc);
alter table public.disruption_events enable row level security;
drop policy if exists "events are readable" on public.disruption_events;
create policy "events are readable" on public.disruption_events for select using (true);   -- booking codes are unguessable; rows hold no personal data
create or replace function public.log_disruption_event() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    insert into public.disruption_events (booking_code, old_status, new_status, note) values (new.booking_code, old.status, new.status, left(coalesce(new.live_update_note, ''), 200));
  end if;
  return new;
end $$;
drop trigger if exists trip_bookings_disruption_log on public.trip_bookings;
create trigger trip_bookings_disruption_log after update on public.trip_bookings for each row execute function public.log_disruption_event();
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'disruption_events') then
    alter publication supabase_realtime add table public.disruption_events;
  end if;
end $$;

-- 6. schedule columns for the zero-delay buffer math (Admin > Schedule panel writes these) ----------------------------------------------
alter table public.trip_bookings add column if not exists intercity_departure timestamptz;
alter table public.trip_bookings add column if not exists intercity_arrival timestamptz;
alter table public.trip_bookings add column if not exists drive_min integer;
alter table public.trip_bookings add column if not exists delay_min integer default 0;
alter table public.trip_bookings add column if not exists arrival_delay_min integer;

-- 7. api_cache: the 2-hour cache for search / route / weather / media (read and written ONLY by the server with the service-role key) ----
create table if not exists public.api_cache (
  cache_key text primary key,
  namespace text not null,
  value jsonb not null,
  expires_at timestamptz not null
);
create index if not exists api_cache_expires_idx on public.api_cache (expires_at);
alter table public.api_cache enable row level security;   -- no policies on purpose: the anon/publishable key can neither read nor write it
-- optional housekeeping (Supabase pg_cron): select cron.schedule('api-cache-sweep', '17 * * * *', $$delete from public.api_cache where expires_at < now()$$);
