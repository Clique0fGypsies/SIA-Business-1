-- =============================================================================
-- 002_sia_ops_and_deals.sql
-- Select Intelligence Analytics (SIA) - Phase 4 Persistence Tables
-- Ops State, Saved Deal Workspaces, Tour Field Notes, Stripe Entitlements
--
-- Idempotent-friendly: safe to re-run (IF NOT EXISTS / DROP ... IF EXISTS /
-- CREATE OR REPLACE). Runs in a single transaction.
-- Depends on 001_sia_core_schema.sql (organizations, sia_signals, auth.users,
-- public.current_org_id(), public.current_role_in_org(), public.set_updated_at()).
-- =============================================================================

begin;

set local search_path = public, extensions;

-- -----------------------------------------------------------------------------
-- 1. sia_ops_state : singleton / org-scoped operational configuration
-- -----------------------------------------------------------------------------
create table if not exists public.sia_ops_state (
  id                       uuid primary key default gen_random_uuid(),
  org_id                   uuid unique references public.organizations (id) on delete cascade,
  embargo_hours            smallint    not null default 24
    constraint sia_ops_state_embargo_chk check (embargo_hours in (0, 24, 48)),
  refund_decisions         jsonb       not null default '{}'::jsonb,
  monthly_checklist_state  jsonb       not null default '{}'::jsonb,
  last_manual_sync_at      timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
comment on table public.sia_ops_state is
  'Operational command center state (Principal First-Look embargo window, refund exception decisions, 60-min monthly checklist, manual sync timestamp).';
comment on column public.sia_ops_state.org_id is
  'NULL represents the platform-level singleton config; non-NULL represents an org-scoped config.';

-- Guarantee at most one platform singleton row (where org_id IS NULL).
create unique index if not exists sia_ops_state_singleton_ix
  on public.sia_ops_state ((1))
  where org_id is null;

-- -----------------------------------------------------------------------------
-- 2. sia_deal_workspaces : saved user/org Screener & OM Studio deal workspaces
-- -----------------------------------------------------------------------------
create table if not exists public.sia_deal_workspaces (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null default public.current_org_id() references public.organizations (id) on delete cascade,
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  title             text        not null,
  address           text,
  asset_class       text,
  units             integer     constraint sia_deal_workspaces_units_chk check (units is null or units >= 0),
  asking_price      numeric(16,2),
  offer_price       numeric(16,2),
  screener_payload  jsonb       not null default '{}'::jsonb,
  om_payload        jsonb       not null default '{}'::jsonb,
  field_notes       text,
  source_signal_id  uuid references public.sia_signals (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.sia_deal_workspaces is
  'Saved deal pipeline workspaces bridging /signal, /screener, and /om-generator. Strict tenant isolation.';

create index if not exists sia_deal_workspaces_org_updated_ix
  on public.sia_deal_workspaces (org_id, updated_at desc);
create index if not exists sia_deal_workspaces_signal_ix
  on public.sia_deal_workspaces (source_signal_id)
  where source_signal_id is not null;

-- -----------------------------------------------------------------------------
-- 3. sia_field_notes : persisted Drive-By / Tour Mode parcel notes
-- -----------------------------------------------------------------------------
create table if not exists public.sia_field_notes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default public.current_org_id() references public.organizations (id) on delete cascade,
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  target_key  text        not null,
  address     text,
  note        text        not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint sia_field_notes_org_target_uk unique (org_id, target_key)
);
comment on table public.sia_field_notes is
  'Drive-By / Tour Mode field notes keyed by (org_id, target_key). Strict tenant isolation.';

create index if not exists sia_field_notes_org_updated_ix
  on public.sia_field_notes (org_id, updated_at desc);

-- -----------------------------------------------------------------------------
-- 4. sia_stripe_entitlements : Stripe subscription & per-screen credit ledger
-- -----------------------------------------------------------------------------
create table if not exists public.sia_stripe_entitlements (
  id                      uuid primary key default gen_random_uuid(),
  org_id                  uuid not null unique references public.organizations (id) on delete cascade,
  stripe_customer_id      text,
  stripe_subscription_id  text,
  plan_key                text        not null default 'free',
  status                  text        not null default 'inactive',
  quick_screen_credits    integer     not null default 0
    constraint sia_stripe_entitlements_qs_chk check (quick_screen_credits >= 0),
  deep_dive_credits       integer     not null default 0
    constraint sia_stripe_entitlements_dd_chk check (deep_dive_credits >= 0),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
comment on table public.sia_stripe_entitlements is
  'Stripe subscription and per-screen credit ledger. Populated by /api/stripe/webhook (service_role); read-only to org members.';

create unique index if not exists sia_stripe_entitlements_cust_ix
  on public.sia_stripe_entitlements (stripe_customer_id)
  where stripe_customer_id is not null;
create unique index if not exists sia_stripe_entitlements_sub_ix
  on public.sia_stripe_entitlements (stripe_subscription_id)
  where stripe_subscription_id is not null;

-- -----------------------------------------------------------------------------
-- 5. updated_at triggers (idempotent drop/create)
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['sia_ops_state','sia_deal_workspaces','sia_field_notes','sia_stripe_entitlements']
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
                   t || '_set_updated_at', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 6. Privileges: lock down anon, grant least privilege to authenticated
-- -----------------------------------------------------------------------------
revoke all on public.sia_ops_state, public.sia_deal_workspaces, public.sia_field_notes, public.sia_stripe_entitlements
  from anon;
revoke all on public.sia_ops_state, public.sia_deal_workspaces, public.sia_field_notes, public.sia_stripe_entitlements
  from authenticated;

grant select, insert, update, delete on public.sia_ops_state           to authenticated;
grant select, insert, update, delete on public.sia_deal_workspaces     to authenticated;
grant select, insert, update, delete on public.sia_field_notes         to authenticated;
grant select                         on public.sia_stripe_entitlements to authenticated;

grant all on public.sia_ops_state, public.sia_deal_workspaces, public.sia_field_notes, public.sia_stripe_entitlements
  to service_role;

-- -----------------------------------------------------------------------------
-- 7. Row Level Security: ENABLE + FORCE on all new tables
-- -----------------------------------------------------------------------------
alter table public.sia_ops_state           enable row level security;
alter table public.sia_ops_state           force  row level security;
alter table public.sia_deal_workspaces     enable row level security;
alter table public.sia_deal_workspaces     force  row level security;
alter table public.sia_field_notes         enable row level security;
alter table public.sia_field_notes         force  row level security;
alter table public.sia_stripe_entitlements enable row level security;
alter table public.sia_stripe_entitlements force  row level security;

-- ---- sia_ops_state (admin/owner on own org; singleton managed by service_role) ----
drop policy if exists sia_ops_state_select_admin   on public.sia_ops_state;
drop policy if exists sia_ops_state_insert_admin   on public.sia_ops_state;
drop policy if exists sia_ops_state_update_admin   on public.sia_ops_state;
drop policy if exists sia_ops_state_delete_owner   on public.sia_ops_state;
drop policy if exists sia_ops_state_select_service on public.sia_ops_state;
drop policy if exists sia_ops_state_insert_service on public.sia_ops_state;
drop policy if exists sia_ops_state_update_service on public.sia_ops_state;
drop policy if exists sia_ops_state_delete_service on public.sia_ops_state;

create policy sia_ops_state_select_admin on public.sia_ops_state
  for select to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
  );

create policy sia_ops_state_insert_admin on public.sia_ops_state
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
  );

create policy sia_ops_state_update_admin on public.sia_ops_state
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
  )
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
  );

create policy sia_ops_state_delete_owner on public.sia_ops_state
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) = 'owner'
  );

create policy sia_ops_state_select_service on public.sia_ops_state for select to service_role using (true);
create policy sia_ops_state_insert_service on public.sia_ops_state for insert to service_role with check (true);
create policy sia_ops_state_update_service on public.sia_ops_state for update to service_role using (true) with check (true);
create policy sia_ops_state_delete_service on public.sia_ops_state for delete to service_role using (true);

-- ---- sia_deal_workspaces (strict tenant isolation; viewer = read-only) ----
drop policy if exists sia_deal_workspaces_select_member  on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_insert_member  on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_update_member  on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_delete_admin   on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_select_service on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_insert_service on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_update_service on public.sia_deal_workspaces;
drop policy if exists sia_deal_workspaces_delete_service on public.sia_deal_workspaces;

create policy sia_deal_workspaces_select_member on public.sia_deal_workspaces
  for select to authenticated
  using (org_id = (select public.current_org_id()));

create policy sia_deal_workspaces_insert_member on public.sia_deal_workspaces
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and created_by = (select auth.uid())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );

create policy sia_deal_workspaces_update_member on public.sia_deal_workspaces
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  )
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );

create policy sia_deal_workspaces_delete_admin on public.sia_deal_workspaces
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin')
  );

create policy sia_deal_workspaces_select_service on public.sia_deal_workspaces for select to service_role using (true);
create policy sia_deal_workspaces_insert_service on public.sia_deal_workspaces for insert to service_role with check (true);
create policy sia_deal_workspaces_update_service on public.sia_deal_workspaces for update to service_role using (true) with check (true);
create policy sia_deal_workspaces_delete_service on public.sia_deal_workspaces for delete to service_role using (true);

-- ---- sia_field_notes (strict tenant isolation; viewer = read-only) ----
drop policy if exists sia_field_notes_select_member  on public.sia_field_notes;
drop policy if exists sia_field_notes_insert_member  on public.sia_field_notes;
drop policy if exists sia_field_notes_update_member  on public.sia_field_notes;
drop policy if exists sia_field_notes_delete_member  on public.sia_field_notes;
drop policy if exists sia_field_notes_select_service on public.sia_field_notes;
drop policy if exists sia_field_notes_insert_service on public.sia_field_notes;
drop policy if exists sia_field_notes_update_service on public.sia_field_notes;
drop policy if exists sia_field_notes_delete_service on public.sia_field_notes;

create policy sia_field_notes_select_member on public.sia_field_notes
  for select to authenticated
  using (org_id = (select public.current_org_id()));

create policy sia_field_notes_insert_member on public.sia_field_notes
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and created_by = (select auth.uid())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );

create policy sia_field_notes_update_member on public.sia_field_notes
  for update to authenticated
  using (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  )
  with check (
    org_id = (select public.current_org_id())
    and (select public.current_role_in_org()) in ('owner','admin','analyst','principal')
  );

create policy sia_field_notes_delete_member on public.sia_field_notes
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (
      (select public.current_role_in_org()) in ('owner','admin')
      or (created_by = (select auth.uid()) and (select public.current_role_in_org()) in ('analyst','principal'))
    )
  );

create policy sia_field_notes_select_service on public.sia_field_notes for select to service_role using (true);
create policy sia_field_notes_insert_service on public.sia_field_notes for insert to service_role with check (true);
create policy sia_field_notes_update_service on public.sia_field_notes for update to service_role using (true) with check (true);
create policy sia_field_notes_delete_service on public.sia_field_notes for delete to service_role using (true);

-- ---- sia_stripe_entitlements (read: org members; write: service_role only) ----
drop policy if exists sia_stripe_entitlements_select_member  on public.sia_stripe_entitlements;
drop policy if exists sia_stripe_entitlements_select_service on public.sia_stripe_entitlements;
drop policy if exists sia_stripe_entitlements_insert_service on public.sia_stripe_entitlements;
drop policy if exists sia_stripe_entitlements_update_service on public.sia_stripe_entitlements;
drop policy if exists sia_stripe_entitlements_delete_service on public.sia_stripe_entitlements;

create policy sia_stripe_entitlements_select_member on public.sia_stripe_entitlements
  for select to authenticated
  using (org_id = (select public.current_org_id()));

create policy sia_stripe_entitlements_select_service on public.sia_stripe_entitlements for select to service_role using (true);
create policy sia_stripe_entitlements_insert_service on public.sia_stripe_entitlements for insert to service_role with check (true);
create policy sia_stripe_entitlements_update_service on public.sia_stripe_entitlements for update to service_role using (true) with check (true);
create policy sia_stripe_entitlements_delete_service on public.sia_stripe_entitlements for delete to service_role using (true);

commit;
