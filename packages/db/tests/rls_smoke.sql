-- =============================================================================
-- tests/rls_smoke.sql
-- End-to-end Row Level Security verification for 001_sia_core_schema.sql.
--
-- Runs inside a single transaction and rolls back at the end so it leaves no
-- test data behind. Execute as postgres / supabase_admin against a migrated DB:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/tests/rls_smoke.sql
-- =============================================================================

begin;

set local search_path = public, extensions;

-- -----------------------------------------------------------------------------
-- 1. Seed deterministic fixture users, orgs, and rows (as superuser)
-- -----------------------------------------------------------------------------
do $$
declare
  v_org_a         uuid := '11111111-1111-1111-1111-111111111111';
  v_org_b         uuid := '22222222-2222-2222-2222-222222222222';
  v_u_principal   uuid := 'aaaaaaaa-0001-0001-0001-000000000001';
  v_u_analyst     uuid := 'aaaaaaaa-0002-0002-0002-000000000002';
  v_u_viewer      uuid := 'aaaaaaaa-0003-0003-0003-000000000003';
  v_u_admin       uuid := 'aaaaaaaa-0004-0004-0004-000000000004';
  v_u_other_org   uuid := 'bbbbbbbb-0001-0001-0001-000000000001';
  v_sale_id       uuid := 'cccccccc-0001-0001-0001-000000000001';
begin
  -- Fixture auth.users rows (Supabase auth schema)
  insert into auth.users (id, email) values
    (v_u_principal, 'principal@orga.test'),
    (v_u_analyst,   'analyst@orga.test'),
    (v_u_viewer,    'viewer@orga.test'),
    (v_u_admin,     'admin@orga.test'),
    (v_u_other_org, 'principal@orgb.test')
  on conflict (id) do nothing;

  insert into public.organizations (id, name, slug, plan, principal_first_look_hours) values
    (v_org_a, 'Alpha Capital', 'alpha-capital-smoke', 'principal', 24),
    (v_org_b, 'Beta Partners', 'beta-partners-smoke', 'principal', 48);

  insert into public.profiles (id, org_id, role, default_county_fips) values
    (v_u_principal, v_org_a, 'principal', array['17031']),
    (v_u_analyst,   v_org_a, 'analyst',   array['17031']),
    (v_u_viewer,    v_org_a, 'viewer',    array['17031']),
    (v_u_admin,     v_org_a, 'admin',     array['17031']),
    (v_u_other_org, v_org_b, 'principal', array['48201']);

  insert into public.sia_daily_sales (
    id, county_fips, state_code, source_system, source_record_id, dedupe_key,
    parcel_id, situs_address, city, sale_date, sale_price, geom
  ) values (
    v_sale_id, '17031', 'IL', 'cook_recorder', 'REC-SMOKE-1', 'smoke:17031:REC-SMOKE-1',
    '17-09-100-001', '100 N LaSalle St', 'Chicago', current_date - 1, 12500000.00,
    extensions.st_geogfromtext('SRID=4326;POINT(-87.6324 41.8832)')
  );

  -- Two signals: one embargoed (score 92, future embargo), one released (score 70, past embargo)
  insert into public.sia_signals (
    county_fips, parcel_id, address, signal_type, signal_score,
    detected_at, embargo_until, dedupe_key
  ) values
    ('17031', '17-09-100-001', '100 N LaSalle St', 'cmbs_maturity', 92,
     now(), now() + interval '24 hours', 'smoke:sig:embargoed'),
    ('17031', '17-09-100-002', '200 N LaSalle St', 'permit', 70,
     now() - interval '2 hours', now() - interval '2 hours', 'smoke:sig:released');

  -- Comps: 1 public_benchmark, 1 principal_only for Org A, 1 principal_only for Org B
  insert into public.sia_comps (org_id, visibility, f21_epistemic_tag, address, sale_price, source_daily_sale_id) values
    (null,    'public_benchmark', 'VERIFIED',           'Public Benchmark Plaza', 10000000, v_sale_id),
    (v_org_a, 'principal_only',   'SIA_RUN_RATE',       'Org A Private Comp',     20000000, null),
    (v_org_b, 'principal_only',   'BROKER_PRO_FORMA',   'Org B Private Comp',     30000000, null);

  -- Screen jobs: 1 per org
  insert into public.sia_screen_jobs (org_id, created_by, status, storage_path, filenames, f21_truth_score) values
    (v_org_a, v_u_analyst,   'done',   'org-a/om1.pdf', array['om1.pdf'], 82),
    (v_org_b, v_u_other_org, 'queued', 'org-b/om2.pdf', array['om2.pdf'], null);

  -- Connector health log
  insert into public.connector_health_logs (connector_id, county_fips, state, status, rows_fetched) values
    ('cook_il_sales', '17031', 'IL', 'ok', 42);

  -- Phase 4 tables: ops state, deal workspaces, field notes, stripe entitlements
  insert into public.sia_ops_state (org_id, embargo_hours, refund_decisions, monthly_checklist_state) values
    (null,    24, '{"exc-1":"approved"}'::jsonb, '{"connector_audit":true}'::jsonb),
    (v_org_a, 48, '{"exc-a":"pending"}'::jsonb,  '{"embargo_check":true}'::jsonb),
    (v_org_b, 24, '{}'::jsonb,                   '{}'::jsonb);

  insert into public.sia_deal_workspaces (org_id, created_by, title, address, asset_class, units, asking_price, offer_price) values
    (v_org_a, v_u_analyst,   'Org A Storage Deal', '100 Main St', 'Self-Storage', 120, 1000000.00, 825000.00),
    (v_org_b, v_u_other_org, 'Org B Retail Deal',  '200 Oak Ave', 'Retail',        12, 2500000.00, 2100000.00);

  insert into public.sia_field_notes (org_id, created_by, target_key, address, note) values
    (v_org_a, v_u_analyst,   'parcel:17-09-100-001', '100 N LaSalle St', 'Gate code 4412; roof looks newer'),
    (v_org_b, v_u_other_org, 'parcel:48-01-200-009', '500 Travis St',    'Org B private note');

  insert into public.sia_stripe_entitlements (org_id, stripe_customer_id, plan_key, status, quick_screen_credits, deep_dive_credits) values
    (v_org_a, 'cus_smoke_orga', 'operator_bundle', 'active', 5, 2),
    (v_org_b, 'cus_smoke_orgb', 'signal_pro',      'active', 0, 0);
end $$;

-- -----------------------------------------------------------------------------
-- 2. Verify sia_compute_embargo() unit behavior
-- -----------------------------------------------------------------------------
do $$
declare
  v_t0 timestamptz := '2026-01-01 00:00:00+00';
begin
  assert public.sia_compute_embargo(85::smallint, 24::smallint, v_t0) = v_t0 + interval '24 hours',
    'score 85 should be embargoed by org_hours';
  assert public.sia_compute_embargo(84::smallint, 24::smallint, v_t0) = v_t0,
    'score 84 should not be embargoed';
  assert public.sia_compute_embargo(95::smallint, 0::smallint, v_t0) = v_t0,
    '0-hour window should not delay';
end $$;

-- -----------------------------------------------------------------------------
-- 3. Test as ANON: must have no privileges on any SIA table
-- -----------------------------------------------------------------------------
set local role anon;
do $$
declare v_denied boolean := false;
begin
  begin
    perform 1 from public.sia_daily_sales limit 1;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'anon must not be able to select sia_daily_sales';

  v_denied := false;
  begin
    perform 1 from public.sia_deal_workspaces limit 1;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'anon must not be able to select sia_deal_workspaces';

  v_denied := false;
  begin
    perform 1 from public.sia_ops_state limit 1;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'anon must not be able to select sia_ops_state';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- 4. Test as Org A PRINCIPAL:
--    - Sees BOTH signals (including embargoed 92 via Principal First-Look)
--    - Sees public_benchmark + Org A principal_only comps (NOT Org B)
--    - Sees Org A screen jobs only (NOT Org B)
--    - Cannot read connector_health_logs (admin/owner only)
--    - Cannot write sia_daily_sales
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0001-0001-0001-000000000001","role":"authenticated"}';

do $$
declare
  v_cnt integer;
  v_denied boolean := false;
begin
  select count(*) into v_cnt from public.sia_daily_sales where dedupe_key = 'smoke:17031:REC-SMOKE-1';
  assert v_cnt = 1, 'principal should read sia_daily_sales';

  select count(*) into v_cnt from public.sia_signals where dedupe_key like 'smoke:sig:%';
  assert v_cnt = 2, format('principal should see both signals (embargoed + released), saw %s', v_cnt);

  select count(*) into v_cnt from public.sia_comps where address in ('Public Benchmark Plaza','Org A Private Comp','Org B Private Comp');
  assert v_cnt = 2, format('principal should see public + Org A private comps only, saw %s', v_cnt);

  select count(*) into v_cnt from public.sia_screen_jobs;
  assert v_cnt = 1, format('principal should see only Org A screen jobs, saw %s', v_cnt);

  select count(*) into v_cnt from public.connector_health_logs;
  assert v_cnt = 0, format('principal should NOT see connector_health_logs, saw %s', v_cnt);

  begin
    insert into public.sia_daily_sales (county_fips, source_system, dedupe_key)
    values ('17031', 'hack', 'smoke:hack');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'authenticated principal must not insert into sia_daily_sales';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- 5. Test as Org A ANALYST:
--    - Sees ONLY released signal (score 70), NOT embargoed signal (score 92)
--    - Sees ONLY public_benchmark comp (NOT principal_only)
--    - Can insert a screen job, deal workspace, and field note for Org A
--    - Cannot read sia_ops_state (admin/owner only) or write sia_stripe_entitlements
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0002-0002-0002-000000000002","role":"authenticated"}';

do $$
declare
  v_cnt integer;
  v_denied boolean := false;
begin
  select count(*) into v_cnt from public.sia_signals where dedupe_key like 'smoke:sig:%';
  assert v_cnt = 1, format('analyst should only see released signal, saw %s', v_cnt);

  select count(*) into v_cnt from public.sia_comps where address in ('Public Benchmark Plaza','Org A Private Comp','Org B Private Comp');
  assert v_cnt = 1, format('analyst should see public_benchmark comp only, saw %s', v_cnt);

  insert into public.sia_screen_jobs (org_id, created_by, status, filenames)
  values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0002-0002-0002-000000000002', 'queued', array['t12.xlsx']);

  select count(*) into v_cnt from public.sia_deal_workspaces;
  assert v_cnt = 1, format('analyst should see only Org A deal workspaces, saw %s', v_cnt);

  insert into public.sia_deal_workspaces (org_id, created_by, title, asset_class)
  values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0002-0002-0002-000000000002', 'Analyst New Deal', 'Multifamily');

  select count(*) into v_cnt from public.sia_field_notes;
  assert v_cnt = 1, format('analyst should see only Org A field notes, saw %s', v_cnt);

  insert into public.sia_field_notes (org_id, created_by, target_key, note)
  values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0002-0002-0002-000000000002', 'parcel:new-key', 'Corner lot access');

  select count(*) into v_cnt from public.sia_ops_state;
  assert v_cnt = 0, format('analyst must not see sia_ops_state, saw %s', v_cnt);

  select count(*) into v_cnt from public.sia_stripe_entitlements;
  assert v_cnt = 1, format('analyst should read own org stripe entitlements, saw %s', v_cnt);

  begin
    insert into public.sia_stripe_entitlements (org_id, plan_key)
    values ('11111111-1111-1111-1111-111111111111', 'hacked_plan');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'authenticated analyst must not insert into sia_stripe_entitlements';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- 6. Test as Org A VIEWER:
--    - Read-only on sia_screen_jobs, sia_deal_workspaces, sia_field_notes
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0003-0003-0003-000000000003","role":"authenticated"}';

do $$
declare
  v_cnt integer;
  v_denied boolean := false;
begin
  select count(*) into v_cnt from public.sia_screen_jobs;
  assert v_cnt >= 1, 'viewer should read org screen jobs';

  begin
    insert into public.sia_screen_jobs (org_id, created_by, status, filenames)
    values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0003-0003-0003-000000000003', 'queued', array['nope.pdf']);
  exception when insufficient_privilege then
    v_denied := true;
  when others then
    -- RLS violation raises SQLSTATE 42501 (insufficient_privilege)
    if sqlstate = '42501' then v_denied := true; else raise; end if;
  end;
  assert v_denied, 'viewer must not insert into sia_screen_jobs';

  v_denied := false;
  begin
    insert into public.sia_deal_workspaces (org_id, created_by, title)
    values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0003-0003-0003-000000000003', 'Viewer Denied Deal');
  exception when insufficient_privilege then
    v_denied := true;
  when others then
    if sqlstate = '42501' then v_denied := true; else raise; end if;
  end;
  assert v_denied, 'viewer must not insert into sia_deal_workspaces';

  v_denied := false;
  begin
    insert into public.sia_field_notes (org_id, created_by, target_key, note)
    values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0003-0003-0003-000000000003', 'parcel:denied', 'denied');
  exception when insufficient_privilege then
    v_denied := true;
  when others then
    if sqlstate = '42501' then v_denied := true; else raise; end if;
  end;
  assert v_denied, 'viewer must not insert into sia_field_notes';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- 7. Test as Org A ADMIN:
--    - Can read connector_health_logs and read/update own org sia_ops_state (not Org B or singleton)
--    - Cannot escalate self to owner or switch org via profiles_update_self
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0004-0004-0004-000000000004","role":"authenticated"}';

do $$
declare
  v_cnt integer;
  v_denied boolean := false;
begin
  select count(*) into v_cnt from public.connector_health_logs where connector_id = 'cook_il_sales';
  assert v_cnt = 1, format('admin should read connector_health_logs, saw %s', v_cnt);

  select count(*) into v_cnt from public.sia_ops_state;
  assert v_cnt = 1, format('admin should read only Org A sia_ops_state, saw %s', v_cnt);

  update public.sia_ops_state set embargo_hours = 24
  where org_id = '11111111-1111-1111-1111-111111111111';

  begin
    update public.profiles set role = 'owner' where id = 'aaaaaaaa-0004-0004-0004-000000000004';
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'admin must not escalate own role to owner';
end $$;
reset role;

rollback;
