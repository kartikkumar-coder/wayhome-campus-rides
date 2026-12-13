-- Wayhome: campus-only ride sharing on Supabase
-- Run this file once in Supabase SQL Editor. The KIIT email domain is
-- preconfigured as kiit.ac.in; adjust it only if the official domain changes.

create extension if not exists pgcrypto;

create table if not exists public.app_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.app_config (key, value)
values ('campus_email_domains', '["kiit.ac.in"]'::jsonb)
on conflict (key) do nothing;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null check (length(full_name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  destination text not null check (destination in (
    'Bhubaneswar Railway Station',
    'Biju Patnaik Airport',
    'Cuttack Railway Station'
  )),
  departure_at timestamptz not null,
  pickup_point text not null check (length(pickup_point) between 3 and 80),
  seats_total integer not null check (seats_total between 1 and 6),
  note text not null default '' check (length(note) <= 200),
  host_contact_consent boolean not null default false check (host_contact_consent),
  status text not null default 'OPEN' check (status in ('OPEN', 'FULL', 'CANCELLED')),
  created_at timestamptz not null default now()
);

create table if not exists public.ride_requests (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  rider_id uuid not null references public.profiles(id) on delete cascade,
  note text not null default '' check (length(note) <= 180),
  pickup_confirmed boolean not null default false check (pickup_confirmed),
  rider_contact_consent boolean not null default false check (rider_contact_consent),
  status text not null default 'PENDING' check (status in ('PENDING', 'CONFIRMED', 'DECLINED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id, rider_id)
);

create table if not exists public.ride_reports (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (length(reason) between 1 and 80),
  details text not null default '' check (length(details) <= 500),
  created_at timestamptz not null default now(),
  unique (trip_id, reporter_id)
);

create index if not exists trips_departure_status_idx on public.trips (departure_at, status);
create index if not exists trips_host_departure_idx on public.trips (host_id, departure_at desc);
create index if not exists ride_requests_trip_status_idx on public.ride_requests (trip_id, status);
create index if not exists ride_requests_rider_created_idx on public.ride_requests (rider_id, created_at desc);
create index if not exists ride_reports_created_idx on public.ride_reports (created_at desc);

alter table public.app_config enable row level security;
alter table public.profiles enable row level security;
alter table public.trips enable row level security;
alter table public.ride_requests enable row level security;
alter table public.ride_reports enable row level security;

drop policy if exists "profile owner can read profile" on public.profiles;
create policy "profile owner can read profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists "authenticated users can read active rides" on public.trips;
create policy "authenticated users can read active rides"
  on public.trips for select to authenticated
  using (status <> 'CANCELLED');

drop policy if exists "participants can read ride requests" on public.ride_requests;
create policy "participants can read ride requests"
  on public.ride_requests for select to authenticated
  using (
    rider_id = (select auth.uid())
    or exists (
      select 1 from public.trips t
      where t.id = ride_requests.trip_id and t.host_id = (select auth.uid())
    )
  );

drop policy if exists "reporters can read their reports" on public.ride_reports;
create policy "reporters can read their reports"
  on public.ride_reports for select to authenticated
  using (reporter_id = (select auth.uid()));

revoke all on public.app_config, public.profiles, public.trips, public.ride_requests, public.ride_reports from anon, authenticated;
grant usage on schema public to authenticated;

create or replace function public.enforce_campus_email_domain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed_domains text[];
  user_domain text;
begin
  new.email := lower(btrim(coalesce(new.email, '')));
  user_domain := split_part(new.email, '@', 2);

  select pg_catalog.array_agg(lower(btrim(domain)))
    into allowed_domains
    from public.app_config c,
         pg_catalog.jsonb_array_elements_text(c.value) as domains(domain)
    where c.key = 'campus_email_domains'
      and pg_catalog.jsonb_typeof(c.value) = 'array';

  if pg_catalog.strpos(new.email, '@') < 2
     or pg_catalog.cardinality(coalesce(allowed_domains, array[]::text[])) = 0
     or not (user_domain = any(allowed_domains)) then
    raise exception using
      errcode = 'P0001',
      message = 'Only verified accounts from an approved campus email domain can register.';
  end if;

  return new;
end;
$$;

drop trigger if exists wayhome_enforce_campus_email on auth.users;
create trigger wayhome_enforce_campus_email
  before insert or update of email on auth.users
  for each row execute function public.enforce_campus_email_domain();

create or replace function public.sync_wayhome_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_name text;
begin
  profile_name := pg_catalog.btrim(coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  if profile_name = '' then
    profile_name := pg_catalog.initcap(pg_catalog.replace(pg_catalog.split_part(new.email, '@', 1), '.', ' '));
  end if;
  profile_name := pg_catalog.left(profile_name, 80);
  if profile_name = '' then
    profile_name := 'Campus rider';
  end if;

  insert into public.profiles (id, email, full_name)
  values (new.id, pg_catalog.lower(new.email), profile_name)
  on conflict (id) do update
    set email = excluded.email,
        full_name = case
          when public.profiles.full_name = 'Campus rider' then excluded.full_name
          else public.profiles.full_name
        end;
  return new;
end;
$$;

drop trigger if exists wayhome_profile_created on auth.users;
create trigger wayhome_profile_created
  after insert on auth.users
  for each row execute function public.sync_wayhome_profile();

drop trigger if exists wayhome_profile_updated on auth.users;
create trigger wayhome_profile_updated
  after update of email, raw_user_meta_data on auth.users
  for each row execute function public.sync_wayhome_profile();

create or replace function public.assert_campus_user()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid;
  caller_email text;
  allowed_domains text[];
begin
  caller_id := auth.uid();
  if caller_id is null then
    raise exception using errcode = '42501', message = 'Sign in with your campus account to continue.';
  end if;

  select u.email
    into caller_email
    from auth.users u
    where u.id = caller_id and u.email_confirmed_at is not null;

  if caller_email is null then
    raise exception using errcode = '42501', message = 'Confirm your campus email before using Wayhome.';
  end if;

  select pg_catalog.array_agg(lower(btrim(domain)))
    into allowed_domains
    from public.app_config c,
         pg_catalog.jsonb_array_elements_text(c.value) as domains(domain)
    where c.key = 'campus_email_domains'
      and pg_catalog.jsonb_typeof(c.value) = 'array';

  if pg_catalog.cardinality(coalesce(allowed_domains, array[]::text[])) = 0
     or not (pg_catalog.lower(pg_catalog.split_part(caller_email, '@', 2)) = any(allowed_domains)) then
    raise exception using errcode = '42501', message = 'Your account is not on an approved campus email domain.';
  end if;
  return caller_id;
end;
$$;

create or replace function public.get_board(p_destination text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  caller_id uuid;
  result jsonb;
begin
  caller_id := public.assert_campus_user();
  select pg_catalog.jsonb_build_object(
    'trips',
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', q.id,
          'destination', q.destination,
          'departureAt', q.departure_at,
          'pickupPoint', q.pickup_point,
          'seatsTotal', q.seats_total,
          'seatsAvailable', case when q.seats_total > q.confirmed_count then q.seats_total - q.confirmed_count else 0 end,
          'groupSize', 1 + q.confirmed_count,
          'hostUserId', q.host_id,
          'hostName', q.host_name,
          'note', q.note,
          'status', case when q.status = 'OPEN' and q.confirmed_count >= q.seats_total then 'FULL' else q.status end,
          'pendingCount', case when q.host_id = caller_id then q.pending_count else 0 end
        )
        order by q.departure_at asc
      ),
      '[]'::jsonb
    )
  )
  into result
  from (
    select
      t.id, t.destination, t.departure_at, t.pickup_point, t.seats_total,
      t.host_id, p.full_name as host_name, t.note, t.status,
      count(r.id) filter (where r.status = 'CONFIRMED')::integer as confirmed_count,
      count(r.id) filter (where r.status = 'PENDING')::integer as pending_count
    from public.trips t
    join public.profiles p on p.id = t.host_id
    left join public.ride_requests r on r.trip_id = t.id
    where t.status <> 'CANCELLED'
      and t.departure_at > pg_catalog.now()
      and (p_destination is null or t.destination = p_destination)
    group by t.id, p.full_name
  ) q;

  return result;
end;
$$;

create or replace function public.get_me()
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  caller_id uuid;
  hosted jsonb;
  requested jsonb;
begin
  caller_id := public.assert_campus_user();

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', q.id,
        'destination', q.destination,
        'departureAt', q.departure_at,
        'pickupPoint', q.pickup_point,
        'seatsTotal', q.seats_total,
        'seatsAvailable', case when q.seats_total > q.confirmed_count then q.seats_total - q.confirmed_count else 0 end,
        'groupSize', 1 + q.confirmed_count,
        'hostUserId', q.host_id,
        'hostName', q.host_name,
        'note', q.note,
        'status', case when q.status = 'OPEN' and q.confirmed_count >= q.seats_total then 'FULL' else q.status end,
        'pendingCount', q.pending_count
      )
      order by q.departure_at desc
    ),
    '[]'::jsonb
  )
  into hosted
  from (
    select
      t.id, t.destination, t.departure_at, t.pickup_point, t.seats_total,
      t.host_id, p.full_name as host_name, t.note, t.status,
      count(r.id) filter (where r.status = 'CONFIRMED')::integer as confirmed_count,
      count(r.id) filter (where r.status = 'PENDING')::integer as pending_count
    from public.trips t
    join public.profiles p on p.id = t.host_id
    left join public.ride_requests r on r.trip_id = t.id
    where t.host_id = caller_id
    group by t.id, p.full_name
  ) q;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', r.id,
        'tripId', t.id,
        'destination', t.destination,
        'departureAt', t.departure_at,
        'pickupPoint', t.pickup_point,
        'hostName', hp.full_name,
        'hostEmail', case
          when r.status = 'CONFIRMED' and r.rider_contact_consent and t.host_contact_consent and t.status <> 'CANCELLED'
          then hp.email else null end,
        'requestStatus', r.status,
        'tripStatus', t.status,
        'note', r.note,
        'pickupConfirmed', r.pickup_confirmed
      )
      order by r.created_at desc
    ),
    '[]'::jsonb
  )
  into requested
  from public.ride_requests r
  join public.trips t on t.id = r.trip_id
  join public.profiles hp on hp.id = t.host_id
  where r.rider_id = caller_id;

  return pg_catalog.jsonb_build_object('hostedTrips', hosted, 'riderRequests', requested);
end;
$$;

create or replace function public.create_trip(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid;
  new_trip public.trips%rowtype;
  destination_value text;
  departure_value timestamptz;
  pickup_value text;
  seats_value integer;
  note_value text;
begin
  caller_id := public.assert_campus_user();
  destination_value := pg_catalog.btrim(coalesce(p_payload ->> 'destination', ''));
  departure_value := nullif(p_payload ->> 'departureAt', '')::timestamptz;
  pickup_value := pg_catalog.btrim(coalesce(p_payload ->> 'pickupPoint', ''));
  seats_value := nullif(p_payload ->> 'seatsTotal', '')::integer;
  note_value := pg_catalog.btrim(coalesce(p_payload ->> 'note', ''));

  if destination_value not in ('Bhubaneswar Railway Station', 'Biju Patnaik Airport', 'Cuttack Railway Station') then
    raise exception using errcode = '22023', message = 'Choose a supported destination.';
  end if;
  if departure_value is null or departure_value < pg_catalog.now() + interval '30 minutes'
     or departure_value > pg_catalog.now() + interval '60 days' then
    raise exception using errcode = '22023', message = 'Choose a departure at least 30 minutes from now and within 60 days.';
  end if;
  if pg_catalog.length(pickup_value) < 3 or pg_catalog.length(pickup_value) > 80 then
    raise exception using errcode = '22023', message = 'Enter a campus pickup point between 3 and 80 characters.';
  end if;
  if seats_value is null or seats_value < 1 or seats_value > 6 then
    raise exception using errcode = '22023', message = 'Choose between 1 and 6 available seats.';
  end if;
  if pg_catalog.length(note_value) > 200 then
    raise exception using errcode = '22023', message = 'Keep the ride note under 200 characters.';
  end if;
  if coalesce((p_payload ->> 'shareContactWithRiders')::boolean, false) is not true then
    raise exception using errcode = '22023', message = 'Agree to share your campus email only with riders you confirm.';
  end if;

  insert into public.trips (host_id, destination, departure_at, pickup_point, seats_total, note, host_contact_consent)
  values (caller_id, destination_value, departure_value, pickup_value, seats_value, note_value, true)
  returning * into new_trip;

  return pg_catalog.jsonb_build_object('id', new_trip.id, 'status', new_trip.status);
end;
$$;

create or replace function public.request_seat(p_trip_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid;
  target_trip public.trips%rowtype;
  existing_status text;
  note_value text;
begin
  caller_id := public.assert_campus_user();
  select * into target_trip
    from public.trips t
    where t.id = p_trip_id
    for update;
  if not found or target_trip.status = 'CANCELLED' or target_trip.departure_at <= pg_catalog.now() then
    raise exception using errcode = 'P0002', message = 'This ride is no longer available.';
  end if;
  if target_trip.host_id = caller_id then
    raise exception using errcode = '22023', message = 'You cannot request a seat on your own ride.';
  end if;
  if target_trip.status = 'FULL' then
    raise exception using errcode = '22023', message = 'No seats remain on this ride.';
  end if;
  if not coalesce((p_payload ->> 'confirmPickup')::boolean, false) then
    raise exception using errcode = '22023', message = 'Confirm that you can meet at the listed campus pickup point.';
  end if;
  if not coalesce((p_payload ->> 'shareContact')::boolean, false) then
    raise exception using errcode = '22023', message = 'Agree to share your campus email only if the host confirms your seat.';
  end if;

  note_value := pg_catalog.btrim(coalesce(p_payload ->> 'note', ''));
  if pg_catalog.length(note_value) > 180 then
    raise exception using errcode = '22023', message = 'Keep your note under 180 characters.';
  end if;

  select r.status into existing_status
    from public.ride_requests r
    where r.trip_id = p_trip_id and r.rider_id = caller_id
    for update;
  if found and existing_status <> 'DECLINED' then
    raise exception using errcode = '23505', message = 'You already have a request for this ride.';
  end if;
  if found then
    update public.ride_requests
      set status = 'PENDING', note = note_value, pickup_confirmed = true,
          rider_contact_consent = true, updated_at = pg_catalog.now()
      where trip_id = p_trip_id and rider_id = caller_id;
  else
    insert into public.ride_requests (trip_id, rider_id, note, pickup_confirmed, rider_contact_consent)
    values (p_trip_id, caller_id, note_value, true, true);
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'status', 'PENDING');
end;
$$;

create or replace function public.get_trip_requests(p_trip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  caller_id uuid;
  target_trip public.trips%rowtype;
  request_list jsonb;
begin
  caller_id := public.assert_campus_user();
  select * into target_trip from public.trips t where t.id = p_trip_id;
  if not found or target_trip.host_id <> caller_id then
    raise exception using errcode = '42501', message = 'Only the ride host can review seat requests.';
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'tripId', r.trip_id,
        'riderId', r.rider_id,
        'riderName', rp.full_name,
        'riderEmail', case
          when r.status = 'CONFIRMED' and r.rider_contact_consent and target_trip.host_contact_consent and target_trip.status <> 'CANCELLED'
          then rp.email else null end,
        'note', r.note,
        'pickupConfirmed', r.pickup_confirmed,
        'status', r.status,
        'createdAt', r.created_at
      )
      order by r.created_at asc
    ),
    '[]'::jsonb
  )
  into request_list
  from public.ride_requests r
  join public.profiles rp on rp.id = r.rider_id
  where r.trip_id = p_trip_id;

  return pg_catalog.jsonb_build_object('requests', request_list);
end;
$$;

create or replace function public.decide_request(p_trip_id uuid, p_rider_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid;
  target_trip public.trips%rowtype;
  target_request public.ride_requests%rowtype;
  confirmed_count integer;
begin
  caller_id := public.assert_campus_user();
  if p_status not in ('CONFIRMED', 'DECLINED') then
    raise exception using errcode = '22023', message = 'Choose confirm or decline.';
  end if;

  select * into target_trip
    from public.trips t
    where t.id = p_trip_id
    for update;
  if not found or target_trip.host_id <> caller_id then
    raise exception using errcode = '42501', message = 'Only the ride host can decide seat requests.';
  end if;
  if target_trip.status = 'CANCELLED' then
    raise exception using errcode = '22023', message = 'This ride has been cancelled.';
  end if;

  select * into target_request
    from public.ride_requests r
    where r.trip_id = p_trip_id and r.rider_id = p_rider_id
    for update;
  if not found or target_request.status <> 'PENDING' then
    raise exception using errcode = 'P0002', message = 'This request is no longer pending.';
  end if;

  if p_status = 'CONFIRMED' then
    select count(*)::integer into confirmed_count
      from public.ride_requests r
      where r.trip_id = p_trip_id and r.status = 'CONFIRMED';
    if confirmed_count >= target_trip.seats_total then
      raise exception using errcode = '22023', message = 'No seats remain on this ride.';
    end if;
  end if;

  update public.ride_requests
    set status = p_status, updated_at = pg_catalog.now()
    where id = target_request.id;

  select count(*)::integer into confirmed_count
    from public.ride_requests r
    where r.trip_id = p_trip_id and r.status = 'CONFIRMED';
  update public.trips
    set status = case when confirmed_count >= seats_total then 'FULL' else 'OPEN' end
    where id = p_trip_id;

  return pg_catalog.jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

create or replace function public.cancel_trip(p_trip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid;
  changed integer;
begin
  caller_id := public.assert_campus_user();
  update public.trips
    set status = 'CANCELLED'
    where id = p_trip_id and host_id = caller_id and status <> 'CANCELLED';
  get diagnostics changed = row_count;
  if changed = 0 then
    raise exception using errcode = '42501', message = 'Only the host can cancel an active ride.';
  end if;
  update public.ride_requests
    set status = 'DECLINED', updated_at = pg_catalog.now()
    where trip_id = p_trip_id and status = 'PENDING';
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

create or replace function public.report_ride(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid;
  target_trip public.trips%rowtype;
  reason_value text;
  details_value text;
  new_report_id uuid;
begin
  caller_id := public.assert_campus_user();
  select * into target_trip
    from public.trips t
    where t.id = nullif(p_payload ->> 'tripId', '')::uuid;
  if not found then
    raise exception using errcode = 'P0002', message = 'The ride could not be found.';
  end if;
  if target_trip.host_id = caller_id then
    raise exception using errcode = '22023', message = 'You cannot report your own ride.';
  end if;

  reason_value := pg_catalog.btrim(coalesce(p_payload ->> 'reason', ''));
  details_value := pg_catalog.btrim(coalesce(p_payload ->> 'details', ''));
  if pg_catalog.length(reason_value) < 1 or pg_catalog.length(reason_value) > 80 then
    raise exception using errcode = '22023', message = 'Choose a report reason.';
  end if;
  if pg_catalog.length(details_value) > 500 then
    raise exception using errcode = '22023', message = 'Keep report details under 500 characters.';
  end if;

  insert into public.ride_reports (trip_id, reporter_id, reason, details)
  values (target_trip.id, caller_id, reason_value, details_value)
  on conflict (trip_id, reporter_id) do nothing
  returning id into new_report_id;
  if new_report_id is null then
    raise exception using errcode = '23505', message = 'You have already reported this ride.';
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'reportId', new_report_id);
end;
$$;

revoke all on function public.enforce_campus_email_domain() from public, anon, authenticated;
revoke all on function public.sync_wayhome_profile() from public, anon, authenticated;
revoke all on function public.assert_campus_user() from public, anon, authenticated;
revoke all on function public.get_board(text) from public, anon, authenticated;
revoke all on function public.get_me() from public, anon, authenticated;
revoke all on function public.create_trip(jsonb) from public, anon, authenticated;
revoke all on function public.request_seat(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.get_trip_requests(uuid) from public, anon, authenticated;
revoke all on function public.decide_request(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.cancel_trip(uuid) from public, anon, authenticated;
revoke all on function public.report_ride(jsonb) from public, anon, authenticated;

grant execute on function public.assert_campus_user() to authenticated;
grant execute on function public.get_board(text) to authenticated;
grant execute on function public.get_me() to authenticated;
grant execute on function public.create_trip(jsonb) to authenticated;
grant execute on function public.request_seat(uuid, jsonb) to authenticated;
grant execute on function public.get_trip_requests(uuid) to authenticated;
grant execute on function public.decide_request(uuid, uuid, text) to authenticated;
grant execute on function public.cancel_trip(uuid) to authenticated;
grant execute on function public.report_ride(jsonb) to authenticated;
