-- =============================================================================
-- 001_sia_core_schema.sql
-- Select Intelligence Analytics (SIA) - Signal + Forensic Screener
-- Supabase PostgreSQL + PostGIS + Row Level Security
--
-- Idempotent-friendly: safe to re-run (IF NOT EXISTS / DROP ... IF EXISTS /
-- CREATE OR REPLACE / duplicate_object guards). Runs in one transaction.
--
-- Requirements (Supabase provides all of these):
--   * schema "auth" with auth.users and auth.uid()
--   * roles anon, authenticated, service_role
--   * migration owner (postgres) has BYPASSRLS, so SECURITY DEFINER helpers can
--     read profiles/organizations despite FORCE ROW LEVEL SECURITY.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Extensions
-- -----------------------------------------------------------------------------
create schema if not exists extensions;
create extension if not exists postgis  with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Make PostGIS types resolvable for the rest of this migration.
set local search_path = public, extensions;

-- -----------------------------------------------------------------------------
-- 1. Enum types (guarded: CREATE TYPE has no IF NOT EXISTS)
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.org_role as enum ('owner','admin','analyst','viewer','principal');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.sia_signal_type as enum
    ('permit','assessment_spike','cmbs_maturity','tax_delinquency','sale_flip','other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.shelf_visibility as enum ('public_benchmark','principal_only');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.f21_epistemic_tag as enum
    ('VERIFIED','SIA_RUN_RATE','BROKER_PRO_FORMA','UNVERIFIED_DD_GATE');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.screen_job_status as enum ('queued','running','done','failed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.connector_status as enum
    ('ok','degraded','schema_drift','circuit_open','gated_excluded');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.circuit_state as enum ('closed','open','half_open');
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- 2. Generic trigger function: keep updated_at fresh
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Tenancy: organizations + profiles
-- -----------------------------------------------------------------------------
comment on schema public is 'SIA core schema (see packages/db/README.md)';

create table if not exists public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text        not null,
  slug       text        not null unique,
  plan       text        not null default 'free',
  -- Embargo window (hours) applied to 85+ signals before non-principals see them.
  principal_first_look_hours smallint not null default 24
    constraint organizations_first_look_chk check (principal_first_look_hours in (0, 24, 48)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table  public.organizations is 'Tenant (customer firm). One row per paying organization.';
comment on column public.organizations.principal_first_look_hours is
  'Embargo window for 85+ signals: 0 (none), 24 or 48 hours. Principals always see signals immediately.';

create table if not exists public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  org_id              uuid references public.organizations (id) on delete set null,
  role                public.org_role not null default 'viewer',
  default_county_fips text[] not null default '{}',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
comment on table public.profiles is 'One row per auth user: tenant membership + role. Provisioned by service_role.';
create index if not exists profiles_org_id_idx on public.profiles (org_id);

-- -----------------------------------------------------------------------------
-- 4. RLS helper functions (SECURITY DEFINER, STABLE, locked search_path)
--    Defined after profiles because LANGUAGE sql bodies are validated at create time.
-- -----------------------------------------------------------------------------
create or replace function public.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.org_id from public.profiles p where p.id = auth.uid()
$$;
comment on function public.current_org_id() is 'Org of the calling auth user (NULL if none). Used by RLS policies.';

create or replace function public.current_role_in_org()
returns public.org_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.role from public.profiles p where p.id = auth.uid()
$$;
comment on function public.current_role_in_org() is 'Role of the calling auth user within their org (NULL if none). Used by RLS policies.';

revoke all on function public.current_org_id()      from public, anon;
revoke all on function public.current_role_in_org() from public, anon;
grant execute on function public.current_org_id()      to authenticated, service_role;
grant execute on function public.current_role_in_org() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Embargo logic
-- -----------------------------------------------------------------------------
-- Returns the instant at which a signal becomes visible to non-principals.
-- score >= 85 -> detected_at + org_hours ; otherwise no embargo (== detected_at).
create or replace function public.sia_compute_embargo(
  p_score       smallint,
  p_org_hours   smallint,
  p_detected_at timestamptz default now()
)
returns timestamptz
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p_score >= 85 then p_detected_at + make_interval(hours => coalesce(p_org_hours, 0)::int)
    else p_detected_at
  end
$$;
comment on function public.sia_compute_embargo(smallint, smallint, timestamptz) is
  'detected_at + org_hours when score >= 85, else detected_at (no embargo).';

-- -----------------------------------------------------------------------------
-- 6. sia_daily_sales : 24h semi-live county commercial sale transfers (shared)
-- -----------------------------------------------------------------------------
create table if not exists public.sia_daily_sales (
  id                        uuid primary key default gen_random_uuid(),
  county_fips               char(5)     not null,
  state_code                char(2),
  source_system             text        not null,
  source_record_id          text,
  dedupe_key                text        not null unique,   -- upsert target for the sync worker
  parcel_id                 text,
  situs_address             text,
  city                      text,
  buyer_name                text,
  seller_name               text,
  sale_date                 date,
  recorded_date             date,
  sale_price                numeric(16,2),
  property_class            text,
  asset_class               text,
  building_sqft             integer,
  year_built                smallint,
  geom                      extensions.geography(Point, 4326),
  county_recording_lag_days integer,
  last_synced_at            timestamptz not null default now(),
  source_url                text,
  raw                       jsonb       not null default '{}'::jsonb,
  epistemic_tag             public.f21_epistemic_tag not null default 'VERIFIED',
  is_arms_length            boolean,                        -- NULL = not yet classified
  first_seen_at             timestamptz not null default now(),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
comment on table public.sia_daily_sales is
  'Shared public-record county commercial sale transfers (24h semi-live). Readable by authenticated, writable by service_role only.';
comment on column public.sia_daily_sales.dedupe_key is
  'Deterministic natural key built by the sync worker; ON CONFLICT (dedupe_key) makes upserts at-least-once safe.';
comment on column public.sia_daily_sales.geom is 'WGS84 point. Insert as EWKT ''SRID=4326;POINT(lon lat)'' or GeoJSON via ST_GeogFromText.';
comment on column public.sia_daily_sales.is_arms_length is 'NULL = unknown/unclassified; TRUE/FALSE once classified.';

create index if not exists sia_daily_sales_geom_gix       on public.sia_daily_sales using gist (geom);
create index if not exists sia_daily_sales_county_date_ix on public.sia_daily_sales (county_fips, sale_date desc);
create index if not exists sia_daily_sales_recorded_ix    on public.sia_daily_sales (county_fips, recorded_date desc);
create index if not exists sia_daily_sales_parcel_ix      on public.sia_daily_sales (county_fips, parcel_id);
create index if not exists sia_daily_sales_first_seen_ix  on public.sia_daily_sales (first_seen_at desc);

-- -----------------------------------------------------------------------------
-- 7. sia_signals : stacked distress / permit / tax / CMBS signals (embargoed)
-- -----------------------------------------------------------------------------
create table if not exists public.sia_signals (
  id               uuid primary key default gen_random_uuid(),
  county_fips      char(5)     not null,
  parcel_id        text,
  address          text,
  geom             extensions.geography(Point, 4326),
  signal_type      public.sia_signal_type not null default 'other',
  signal_score     smallint    not null constraint sia_signals_score_chk check (signal_score between 0 and 100),
  score_components jsonb       not null default '{}'::jsonb,
  trigger_summary  text,
  source_url       text,
  detected_at      timestamptz not null default now(),
  -- Stamped by trigger sia_signals_stamp_embargo when omitted (see below).
  embargo_until    timestamptz not null,
  dedupe_key       text        not null unique,             -- upsert target for the sync worker
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table public.sia_signals is
  'Stacked distress signals. 85+ scores are embargoed until embargo_until for non-principal roles (Principal First-Look).';
comment on column public.sia_signals.embargo_until is
  'Visible to non-principals once now() >= embargo_until. Auto-stamped via sia_compute_embargo when NULL on insert.';

create index if not exists sia_signals_geom_gix        on public.sia_signals using gist (geom);
create index if not exists sia_signals_score_ix        on public.sia_signals (signal_score desc);
create index if not exists sia_signals_county_det_ix   on public.sia_signals (county_fips, detected_at desc);
create index if not exists sia_signals_embargo_ix      on public.sia_signals (embargo_until);
create index if not exists sia_signals_parcel_ix       on public.sia_signals (county_fips, parcel_id);

-- Trigger: stamp embargo_until. The window is the LONGEST first-look window
-- configured by any organization (default 24h if none), so one global value is
-- stored per signal. SECURITY DEFINER so it can read organizations under FORCE RLS.
create or replace function public.sia_signals_stamp_embargo()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hours smallint;
begin
  select coalesce(max(o.principal_first_look_hours), 24)::smallint
    into v_hours
    from public.organizations o;

  if tg_op = 'INSERT' then
    if new.embargo_until is null then
      new.embargo_until := public.sia_compute_embargo(new.signal_score, v_hours, new.detected_at);
    end if;
  elsif tg_op = 'UPDATE' then
    -- Re-score / re-detect without an explicit embargo change => recompute.
    if new.embargo_until is not distinct from old.embargo_until
       and (new.signal_score is distinct from old.signal_score
            or new.detected_at is distinct from old.detected_at) then
      new.embargo_until := public.sia_compute_embargo(new.signal_score, v_hours, new.detected_at);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sia_signals_stamp_embargo() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 8. SIA Shelf: sia_comps + sia_owners (multi-tenant)
-- -----------------------------------------------------------------------------
create table if not exists public.sia_comps (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid references public.organizations (id) on delete cascade,  -- NULL = platform-owned
  visibility            public.shelf_visibility   not null default 'principal_only',
  f21_epistemic_tag     public.f21_epistemic_tag  not null default 'UNVERIFIED_DD_GATE',
  address               text        not null,
  city                  text,
  state_code            char(2),
  county_fips           char(5),
  parcel_id             text,
  geom                  extensions.geography(Point, 4326),
  sale_price            numeric(16,2),
  cap_rate              numeric(7,5) constraint sia_comps_cap_rate_chk check (cap_rate is null or (cap_rate >= 0 and cap_rate <= 1)),
  noi                   numeric(16,2),
  asset_class           text,
  building_sqft         integer,
  sale_date             date,
  source_daily_sale_id  uuid references public.sia_daily_sales (id) on delete set null,
  notes                 text,
  created_by            uuid default auth.uid() references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint sia_comps_owner_chk check (visibility = 'public_benchmark' or org_id is not null)
);
comment on table public.sia_comps is 'SIA Shelf comps. public_benchmark rows visible to all authenticated; principal_only rows only to the owning org (principal/owner/admin).';
comment on column public.sia_comps.cap_rate is 'Decimal fraction (0.0625 = 6.25%).';

create index if not exists sia_comps_geom_gix       on public.sia_comps using gist (geom);
create index if not exists sia_comps_county_date_ix on public.sia_comps (county_fips, sale_date desc);
create index if not exists sia_comps_org_ix         on public.sia_comps (org_id, visibility);
create index if not exists sia_comps_source_sale_ix on public.sia_comps (source_daily_sale_id);

create table if not exists public.sia_owners (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid references public.organizations (id) on delete cascade,
  visibility         public.shelf_visibility   not null default 'principal_only',
  f21_epistemic_tag  public.f21_epistemic_tag  not null default 'UNVERIFIED_DD_GATE',
  entity_name        text        not null,
  ubo_name           text,
  mailing_address    text,
  parcels_count      integer     constraint sia_owners_parcels_chk check (parcels_count is null or parcels_count >= 0),
  notes              text,
  created_by         uuid default auth.uid() references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint sia_owners_owner_chk check (visibility = 'public_benchmark' or org_id is not null)
);
comment on table public.sia_owners is 'SIA Shelf owner/entity resolution records (entity -> UBO). Same visibility model as sia_comps.';
create index if not exists sia_owners_org_ix    on public.sia_owners (org_id, visibility);
create index if not exists sia_owners_entity_ix on public.sia_owners (lower(entity_name));

-- -----------------------------------------------------------------------------
-- 9. sia_screen_jobs : Forensic Screener jobs (strict tenant data)
-- -----------------------------------------------------------------------------
create table if not exists public.sia_screen_jobs (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null default public.current_org_id() references public.organizations (id) on delete cascade,
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  status            public.screen_job_status not null default 'queued',
  storage_path      text,
  filenames         text[]      not null default '{}',
  f21_truth_score   smallint    constraint sia_screen_jobs_truth_chk check (f21_truth_score is null or f21_truth_score between 0 and 100),
  result            jsonb,
  error             text,
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  finished_at       timestamptz,
  updated_at        timestamptz not null default now()
);
comment on table public.sia_screen_jobs is 'Uploaded OMs / rent rolls and their forensic screening result. Strict tenant isolation; no public access.';
create index if not exists sia_screen_jobs_org_created_ix on public.sia_screen_jobs (org_id, created_at desc);
create index if not exists sia_screen_jobs_status_ix      on public.sia_screen_jobs (status) where status in ('queued','running');

-- -----------------------------------------------------------------------------
-- 10. connector_health_logs : data-connector observability
-- -----------------------------------------------------------------------------
create table if not exists public.connector_health_logs (
  id              uuid primary key default gen_random_uuid(),
  connector_id    text        not null,
  county_fips     char(5),
  state           text,
  status          public.connector_status not null,
  circuit_state   public.circuit_state    not null default 'closed',
  rows_fetched    integer,
  expected_fields text[]      not null default '{}',
  missing_fields  text[]      not null default '{}',
  http_status     integer,
  latency_ms      integer,
  error           text,
  checked_at      timestamptz not null default now()
);
comment on table public.connector_health_logs is 'County/vendor connector health checks written by the sync worker (service_role). Read by admin/owner.';
create index if not exists connector_health_logs_conn_ix   on public.connector_health_logs (connector_id, checked_at desc);
create index if not exists connector_health_logs_county_ix on public.connector_health_logs (county_fips, checked_at desc);
create index if not exists connector_health_logs_status_ix on public.connector_health_logs (status, checked_at desc);

-- -----------------------------------------------------------------------------
-- 11. updated_at + embargo triggers (drop/create for idempotency)
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['organizations','profiles','sia_daily_sales','sia_signals',
                           'sia_comps','sia_owners','sia_screen_jobs']
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
                   t || '_set_updated_at', t);
  end loop;
end $$;

drop trigger if exists sia_signals_stamp_embargo on public.sia_signals;
create trigger sia_signals_stamp_embargo
  before insert or update on public.sia_signals
  for each row execute function public.sia_signals_stamp_embargo();

-- -----------------------------------------------------------------------------
-- 12. Privileges: lock down anon, grant least privilege to authenticated
--     (Supabase default privileges would otherwise grant ALL to anon/authenticated.)
-- -----------------------------------------------------------------------------
revoke all on public.organizations, public.profiles, public.sia_daily_sales, public.sia_signals,
              public.sia_comps, public.sia_owners, public.sia_screen_jobs, public.connector_health_logs
  from anon;
revoke all on public.organizations, public.profiles, public.sia_daily_sales, public.sia_signals,
              public.sia_comps, public.sia_owners, public.sia_screen_jobs, public.connector_health_logs
  from authenticated;

grant select, update                 on public.organizations         to authenticated;
grant select, update, delete         on public.profiles              to authenticated;
grant select                         on public.sia_daily_sales       to authenticated;
grant select                         on public.sia_signals           to authenticated;
grant select, insert, update, delete on public.sia_comps             to authenticated;
grant select, insert, update, delete on public.sia_owners            to authenticated;
grant select, insert, update, delete on public.sia_screen_jobs       to authenticated;
grant select                         on public.connector_health_logs to authenticated;

grant all on public.organizations, public.profiles, public.sia_daily_sales, public.sia_signals,
             public.sia_comps, public.sia_owners, public.sia_screen_jobs, public.connector_health_logs
  to service_role;

-- -----------------------------------------------------------------------------
-- 13. Row Level Security: ENABLE + FORCE on every table
-- -----------------------------------------------------------------------------
alter table public.organizations         enable row level security;
alter table public.organizations         force  row level security;
alter table public.profiles              enable row level security;
alter table public.profiles              force  row level security;
alter table public.sia_daily_sales       enable row level security;
alter table public.sia_daily_sales       force  row level security;
alter table public.sia_signals           enable row level security;
alter table public.sia_signals           force  row level security;
alter table public.sia_comps             enable row level security;
alter table public.sia_comps             force  row level security;
alter table public.sia_owners            enable row level security;
alter table public.sia_owners            force  row level security;
alter table public.sia_screen_jobs       enable row level security;
alter table public.sia_screen_jobs       force  row level security;
alter table public.connector_health_logs enable row level security;
alter table public.connector_health_logs force  row level security;

-- Notes on policy style:
--  * (select fn()) wrappers make Postgres evaluate helpers once per statement (initPlan).
--  * service_role has BYPASSRLS in Supabase; explicit service_role policies are
--    kept anyway so intent is documented and behaviour survives a role change.

-- ---- organizations ----------------------------------------------------------
drop policy if exists organizations_select_member  on public.organizations;
drop policy if exists organizations_insert_service on public.organizations;
drop policy if exists organizations_update_admin   on public.organizations;
drop policy if exists organizations_delete_service on public.organizations;
drop policy if exists organizations_select_service on public.organizations;
drop policy if exists organizations_update_service on public.organizations;

create policy organizations_select_member on public.organizations
  for select to authenticated
  using (id = (select public.current_org_id()));

create policy organizations_insert_service on public.organizations
  for insert to service_role with check (true);

create policy organizations_update_admin on public.organizations
  for update to authenticated
  using      (id = (select public.current_org_id()) and (select public.current_role_in_org()) in ('owner','admin'))
  with check (id = (select public.current_org_id()) and (select public.current_role_in_org()) in ('owner','admin'));

create policy organizations_delete_service on public.organizations
  for delete to service_role using (true);

create policy organizations_select_service on public.organizations
  for select to service_role using (true);
create policy organizations_update_service on public.organizations
  for update to service_role using (true) with check (true);

-- ---- profiles ---------------------------------------------------------------
drop policy if exists profiles_select_self_or_org  on public.profiles;
drop policy if exists profiles_insert_service      on public.profiles;
drop policy if exists profiles_update_self         on public.profiles;
drop policy if exists profiles_update_admin        on public.profiles;
drop policy if exists profiles_delete_admin        on public.profiles;
drop policy if exists profiles_select_service      on public.profiles;
drop policy if exists profiles_update_service      on public.profiles;
drop policy if exists profiles_delete_service      on public.profiles;

create policy profiles_select_self_or_org on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or org_id = (select public.current_org_id()));

create policy profiles_insert_service on public.profiles
  for insert to service_role with check (true);

-- A user may edit their own row but cannot change their org or role
-- (the helpers return the CURRENT stored values, so new values must match).
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (
    id = (select auth.uid())
    and org_id is not distinct from (select public.current_org_id())
    and role = (select public.current_role_in_org())
  );

-- Owners/admins manage members of their own org; only owners may touch/assign 'owner'.
create policy profiles_update_admin on public.profiles
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
    and ((select public.current_role_in_org()) = 'owner' or role <> 'owner')
  )
  with check (
    org_id = (select public.current_org_id())
    and ((select public.current_role_in_org()) = 'owner' or role <> 'owner')
  );

create policy profiles_delete_admin on public.profiles
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and id <> (select auth.uid())
    and (select public.current_role_in_org()) in ('owner','admin')
    and ((select public.current_role_in_org()) = 'owner' or role <> 'owner')
  );

create policy profiles_select_service on public.profiles for select to service_role using (true);
create policy profiles_update_service on public.profiles for update to service_role using (true) with check (true);
create policy profiles_delete_service on public.profiles for delete to service_role using (true);

-- ---- sia_daily_sales (public record: read = any authenticated, write = service_role) ----
drop policy if exists sia_daily_sales_select_auth    on public.sia_daily_sales;
drop policy if exists sia_daily_sales_select_service on public.sia_daily_sales;
drop policy if exists sia_daily_sales_insert_service on public.sia_daily_sales;
drop policy if exists sia_daily_sales_update_service on public.sia_daily_sales;
drop policy if exists sia_daily_sales_delete_service on public.sia_daily_sales;

create policy sia_daily_sales_select_auth on public.sia_daily_sales
  for select to authenticated using (true);
create policy sia_daily_sales_select_service on public.sia_daily_sales
  for select to service_role using (true);
create policy sia_daily_sales_insert_service on public.sia_daily_sales
  for insert to service_role with check (true);
create policy sia_daily_sales_update_service on public.sia_daily_sales
  for update to service_role using (true) with check (true);
create policy sia_daily_sales_delete_service on public.sia_daily_sales
  for delete to service_role using (true);

-- ---- sia_signals (embargo / Principal First-Look) ---------------------------
drop policy if exists sia_signals_select_member  on public.sia_signals;
drop policy if exists sia_signals_select_service on public.sia_signals;
drop policy if exists sia_signals_insert_service on public.sia_signals;
drop policy if exists sia_signals_update_service on public.sia_signals;
drop policy if exists sia_signals_delete_service on public.sia_signals;

-- Org members see a signal once the embargo has lapsed; principals see it immediately.
create policy sia_signals_select_member on public.sia_signals
  for select to authenticated
  using (
    (select public.current_org_id()) is not null
    and (
      now() >= embargo_until
      or (select public.current_role_in_org()) = 'principal'
    )
  );
create policy sia_signals_select_service on public.sia_signals
  for select to service_role using (true);
create policy sia_signals_insert_service on public.sia_signals
  for insert to service_role with check (true);
create policy sia_signals_update_service on public.sia_signals
  for update to service_role using (true) with check (true);
create policy sia_signals_delete_service on public.sia_signals
  for delete to service_role using (true);

-- ---- sia_comps --------------------------------------------------------------
drop policy if exists sia_comps_select_member  on public.sia_comps;
drop policy if exists sia_comps_insert_member  on public.sia_comps;
drop policy if exists sia_comps_update_member  on public.sia_comps;
drop policy if exists sia_comps_delete_member  on public.sia_comps;
drop policy if exists sia_comps_select_service on public.sia_comps;
drop policy if exists sia_comps_insert_service on public.sia_comps;
drop policy if exists sia_comps_update_service on public.sia_comps;
drop policy if exists sia_comps_delete_service on public.sia_comps;

create policy sia_comps_select_member on public.sia_comps
  for select to authenticated
  using (
    visibility = 'public_benchmark'
    or (
      org_id = (select public.current_org_id())
      and (select public.current_role_in_org()) in ('principal','owner','admin')
    )
  );
-- Writes: org members (not viewers) on rows owned by their own org only.
create policy sia_comps_insert_member on public.sia_comps
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );
create policy sia_comps_update_member on public.sia_comps
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  )
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );
create policy sia_comps_delete_member on public.sia_comps
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','principal')
  );
create policy sia_comps_select_service on public.sia_comps for select to service_role using (true);
create policy sia_comps_insert_service on public.sia_comps for insert to service_role with check (true);
create policy sia_comps_update_service on public.sia_comps for update to service_role using (true) with check (true);
create policy sia_comps_delete_service on public.sia_comps for delete to service_role using (true);

-- ---- sia_owners (same model as comps) ---------------------------------------
drop policy if exists sia_owners_select_member  on public.sia_owners;
drop policy if exists sia_owners_insert_member  on public.sia_owners;
drop policy if exists sia_owners_update_member  on public.sia_owners;
drop policy if exists sia_owners_delete_member  on public.sia_owners;
drop policy if exists sia_owners_select_service on public.sia_owners;
drop policy if exists sia_owners_insert_service on public.sia_owners;
drop policy if exists sia_owners_update_service on public.sia_owners;
drop policy if exists sia_owners_delete_service on public.sia_owners;

create policy sia_owners_select_member on public.sia_owners
  for select to authenticated
  using (
    visibility = 'public_benchmark'
    or (
      org_id = (select public.current_org_id())
      and (select public.current_role_in_org()) in ('principal','owner','admin')
    )
  );
create policy sia_owners_insert_member on public.sia_owners
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );
create policy sia_owners_update_member on public.sia_owners
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  )
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );
create policy sia_owners_delete_member on public.sia_owners
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','principal')
  );
create policy sia_owners_select_service on public.sia_owners for select to service_role using (true);
create policy sia_owners_insert_service on public.sia_owners for insert to service_role with check (true);
create policy sia_owners_update_service on public.sia_owners for update to service_role using (true) with check (true);
create policy sia_owners_delete_service on public.sia_owners for delete to service_role using (true);

-- ---- sia_screen_jobs (STRICT tenant isolation; viewer = read-only) ----------
drop policy if exists sia_screen_jobs_select_member  on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_insert_member  on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_update_member  on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_delete_member  on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_select_service on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_insert_service on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_update_service on public.sia_screen_jobs;
drop policy if exists sia_screen_jobs_delete_service on public.sia_screen_jobs;

create policy sia_screen_jobs_select_member on public.sia_screen_jobs
  for select to authenticated
  using (org_id = (select public.current_org_id()));
create policy sia_screen_jobs_insert_member on public.sia_screen_jobs
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and created_by = (select auth.uid())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );
create policy sia_screen_jobs_update_member on public.sia_screen_jobs
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  )
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );
create policy sia_screen_jobs_delete_member on public.sia_screen_jobs
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
  );
create policy sia_screen_jobs_select_service on public.sia_screen_jobs for select to service_role using (true);
create policy sia_screen_jobs_insert_service on public.sia_screen_jobs for insert to service_role with check (true);
create policy sia_screen_jobs_update_service on public.sia_screen_jobs for update to service_role using (true) with check (true);
create policy sia_screen_jobs_delete_service on public.sia_screen_jobs for delete to service_role using (true);

-- ---- connector_health_logs (read: admin/owner/service_role; write: service_role) ----
drop policy if exists connector_health_logs_select_admin   on public.connector_health_logs;
drop policy if exists connector_health_logs_select_service on public.connector_health_logs;
drop policy if exists connector_health_logs_insert_service on public.connector_health_logs;
drop policy if exists connector_health_logs_update_service on public.connector_health_logs;
drop policy if exists connector_health_logs_delete_service on public.connector_health_logs;

create policy connector_health_logs_select_admin on public.connector_health_logs
  for select to authenticated
  using ((select public.current_role_in_org()) in ('owner','admin'));
create policy connector_health_logs_select_service on public.connector_health_logs
  for select to service_role using (true);
create policy connector_health_logs_insert_service on public.connector_health_logs
  for insert to service_role with check (true);
create policy connector_health_logs_update_service on public.connector_health_logs
  for update to service_role using (true) with check (true);
create policy connector_health_logs_delete_service on public.connector_health_logs
  for delete to service_role using (true);

commit;
