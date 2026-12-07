-- =============================================================================
-- seed/dev_seed.sql
-- Minimal local development seed data (idempotent via ON CONFLICT DO NOTHING).
-- Run as service_role / postgres after 001_sia_core_schema.sql.
-- =============================================================================

begin;

set local search_path = public, extensions;

insert into public.organizations (id, name, slug, plan, principal_first_look_hours)
values
  ('00000000-0000-0000-0000-000000000001', 'SIA Demo Principal Partners', 'sia-demo', 'principal', 24)
on conflict (slug) do nothing;

insert into public.sia_daily_sales (
  county_fips, state_code, source_system, source_record_id, dedupe_key,
  parcel_id, situs_address, city, buyer_name, seller_name,
  sale_date, recorded_date, sale_price, property_class, asset_class,
  building_sqft, year_built, geom, county_recording_lag_days,
  source_url, raw, epistemic_tag, is_arms_length
) values (
  '17031', 'IL', 'cook_county_open_data', 'DOC-2026-0001234', '17031:cook_county_open_data:DOC-2026-0001234',
  '17-09-410-014-0000', '225 W Wacker Dr', 'Chicago', 'Wacker Holdings LLC', 'Riverfront Office Trust',
  current_date - 3, current_date - 1, 48500000.00, '5-91', 'office',
  650000, 1989, extensions.st_geogfromtext('SRID=4326;POINT(-87.6371 41.8866)'), 2,
  'https://datacatalog.cookcountyil.gov/example/DOC-2026-0001234',
  '{"doc_type":"DEED","verified":true}'::jsonb, 'VERIFIED', true
) on conflict (dedupe_key) do nothing;

insert into public.sia_signals (
  county_fips, parcel_id, address, geom, signal_type, signal_score,
  score_components, trigger_summary, source_url, detected_at, embargo_until, dedupe_key
) values (
  '17031', '17-09-410-014-0000', '225 W Wacker Dr, Chicago, IL',
  extensions.st_geogfromtext('SRID=4326;POINT(-87.6371 41.8866)'),
  'cmbs_maturity', 91,
  '{"cmbs_maturity_days":60,"dscr":0.94,"tax_spike_pct":18}'::jsonb,
  'CMBS loan maturing in 60d with DSCR 0.94x and 18% assessment jump.',
  'https://example.org/cmbs/17-09-410-014',
  now(), null, '17031:17-09-410-014-0000:cmbs_maturity:2026-Q1'
) on conflict (dedupe_key) do nothing;

insert into public.sia_comps (
  org_id, visibility, f21_epistemic_tag, address, city, state_code, county_fips,
  geom, sale_price, cap_rate, noi, asset_class, building_sqft, sale_date, notes
) values (
  null, 'public_benchmark', 'VERIFIED', '150 N Riverside Plaza', 'Chicago', 'IL', '17031',
  extensions.st_geogfromtext('SRID=4326;POINT(-87.6394 41.8842)'),
  185000000.00, 0.06750, 12487500.00, 'office', 1200000, current_date - 45,
  'Public benchmark comp for local development.'
);

insert into public.connector_health_logs (
  connector_id, county_fips, state, status, circuit_state,
  rows_fetched, expected_fields, missing_fields, http_status, latency_ms
) values (
  'cook_il_socrata', '17031', 'IL', 'ok', 'closed',
  128, array['parcel_id','sale_price','sale_date'], '{}', 200, 412
);

commit;
