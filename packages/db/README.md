# SIA Cloud Database (`packages/db`)

PostgreSQL + PostGIS + Row Level Security (RLS) schema for **Select Intelligence Analytics (SIA)** — powering **SIA Signal** (24h semi-live CRE sales & stacked distress feed) and the **Forensic Screener** (multi-tenant OM / rent-roll auditing).

## Files

- `migrations/001_sia_core_schema.sql` — idempotent-friendly core schema, PostGIS indexes, helper functions, embargo trigger, and `ENABLE` + `FORCE` RLS policies.
- `migrations/002_sia_ops_and_deals.sql` — Phase 4 persistence tables (`sia_ops_state`, `sia_deal_workspaces`, `sia_field_notes`, `sia_stripe_entitlements`) with `ENABLE` + `FORCE` RLS and `anon` revoked.
- `tests/rls_smoke.sql` — transactional RLS smoke test using `set local role` and `request.jwt.claims`.
- `seed/dev_seed.sql` — minimal local development seed data.

## Table Overview

| Table | Tenancy | Purpose |
|---|---|---|
| `organizations` | Tenant root | Customer firm, subscription plan, and `principal_first_look_hours` (`0`, `24`, or `48`). |
| `profiles` | Tenant member | 1:1 with `auth.users`; stores `org_id`, `role` (`owner \| admin \| analyst \| viewer \| principal`), and `default_county_fips`. |
| `sia_daily_sales` | Shared public record | 24h semi-live county commercial sale transfers with WGS84 `geom` and `dedupe_key`. |
| `sia_signals` | Shared (embargoed) | Stacked distress/permit/tax/CMBS signals (`0..100`) with Principal First-Look embargo. |
| `sia_comps` | Multi-tenant shelf | CRE comps (`public_benchmark` or `principal_only`), F21 epistemic tag, optional FK to `sia_daily_sales`. |
| `sia_owners` | Multi-tenant shelf | Entity-to-UBO resolution records with the same visibility model as `sia_comps`. |
| `sia_screen_jobs` | Strict tenant | Uploaded OMs/rent rolls, processing status, F21 truth score, and forensic JSON result. |
| `connector_health_logs` | Ops / Admin | County/vendor connector health, schema-drift fields, circuit breaker state, and latency. |
| `sia_ops_state` | Ops / Admin (singleton or org) | Principal First-Look embargo config (`0/24/48h`), refund decisions, monthly checklist, and manual sync timestamp. |
| `sia_deal_workspaces` | Strict tenant | Saved deal workspaces bridging `/signal`, `/screener`, and `/om-generator` (`screener_payload`, `om_payload`, `field_notes`). |
| `sia_field_notes` | Strict tenant | Persisted Drive-By / Tour Mode parcel notes keyed by `(org_id, target_key)`. |
| `sia_stripe_entitlements` | Strict tenant (webhook-managed) | Stripe subscription status and Quick Screen / Deep Dive credit ledger (`service_role` write, org read). |

## ERD

```mermaid
erDiagram
  AUTH_USERS ||--o| PROFILES : "1:1 id"
  ORGANIZATIONS ||--o{ PROFILES : "org_id"
  ORGANIZATIONS ||--o{ SIA_COMPS : "org_id (nullable)"
  ORGANIZATIONS ||--o{ SIA_OWNERS : "org_id (nullable)"
  ORGANIZATIONS ||--o{ SIA_SCREEN_JOBS : "org_id"
  ORGANIZATIONS ||--o| SIA_OPS_STATE : "org_id (nullable)"
  ORGANIZATIONS ||--o{ SIA_DEAL_WORKSPACES : "org_id"
  ORGANIZATIONS ||--o{ SIA_FIELD_NOTES : "org_id"
  ORGANIZATIONS ||--o| SIA_STRIPE_ENTITLEMENTS : "org_id"
  SIA_DAILY_SALES ||--o{ SIA_COMPS : "source_daily_sale_id"
  SIA_SIGNALS ||--o{ SIA_DEAL_WORKSPACES : "source_signal_id"

  ORGANIZATIONS {
    uuid id PK
    text name
    text slug UK
    text plan
    smallint principal_first_look_hours
  }
  PROFILES {
    uuid id PK
    uuid org_id FK
    org_role role
    text[] default_county_fips
  }
  SIA_DAILY_SALES {
    uuid id PK
    char5 county_fips
    text dedupe_key UK
    date sale_date
    numeric sale_price
    geography geom
  }
  SIA_SIGNALS {
    uuid id PK
    char5 county_fips
    text dedupe_key UK
    sia_signal_type signal_type
    smallint signal_score
    timestamptz detected_at
    timestamptz embargo_until
    geography geom
  }
  SIA_COMPS {
    uuid id PK
    uuid org_id FK
    shelf_visibility visibility
    f21_epistemic_tag f21_epistemic_tag
    uuid source_daily_sale_id FK
    geography geom
  }
  SIA_OWNERS {
    uuid id PK
    uuid org_id FK
    shelf_visibility visibility
    f21_epistemic_tag f21_epistemic_tag
    text entity_name
    text ubo_name
  }
  SIA_SCREEN_JOBS {
    uuid id PK
    uuid org_id FK
    uuid created_by FK
    screen_job_status status
    smallint f21_truth_score
  }
  CONNECTOR_HEALTH_LOGS {
    uuid id PK
    text connector_id
    char5 county_fips
    connector_status status
    circuit_state circuit_state
  }
  SIA_OPS_STATE {
    uuid id PK
    uuid org_id FK
    smallint embargo_hours
    timestamptz last_manual_sync_at
  }
  SIA_DEAL_WORKSPACES {
    uuid id PK
    uuid org_id FK
    uuid source_signal_id FK
    text title
  }
  SIA_FIELD_NOTES {
    uuid id PK
    uuid org_id FK
    text target_key
  }
  SIA_STRIPE_ENTITLEMENTS {
    uuid id PK
    uuid org_id FK
    text plan_key
    text status
  }
```

## RLS Matrix (Table × Role)

`anon` has **all privileges revoked** on every table. `service_role` has full read/write access on every table. RLS is both `ENABLED` and `FORCED` on all 12 tables.

| Table | `viewer` | `analyst` | `principal` | `admin` / `owner` | `service_role` |
|---|---|---|---|---|---|
| `organizations` | Select own org | Select own org | Select own org | Select & update own org | Full |
| `profiles` | Select org; update own non-role fields | Select org; update own non-role fields | Select org; update own non-role fields | Select org; update/delete org members (only `owner` may touch `owner`) | Full |
| `sia_daily_sales` | Select all | Select all | Select all | Select all | Full |
| `sia_signals` | Select when `now() >= embargo_until` | Select when `now() >= embargo_until` | **Select immediately** (First-Look) | Select when `now() >= embargo_until` | Full |
| `sia_comps` | Select `public_benchmark` | Select `public_benchmark`; insert/update own org | Select `public_benchmark` + own org `principal_only`; insert/update/delete own org | Select `public_benchmark` + own org `principal_only`; insert/update/delete own org | Full |
| `sia_owners` | Select `public_benchmark` | Select `public_benchmark`; insert/update own org | Select `public_benchmark` + own org `principal_only`; insert/update/delete own org | Select `public_benchmark` + own org `principal_only`; insert/update/delete own org | Full |
| `sia_screen_jobs` | Select own org (**read-only**) | Select/insert/update own org | Select/insert/update own org | Select/insert/update/delete own org | Full |
| `connector_health_logs` | None | None | None | Select all | Full |
| `sia_ops_state` | None | None | None | Select/insert/update own org (`owner` delete) | Full (incl. platform singleton) |
| `sia_deal_workspaces` | Select own org (**read-only**) | Select/insert/update own org | Select/insert/update own org | Select/insert/update/delete own org | Full |
| `sia_field_notes` | Select own org (**read-only**) | Select/insert/update/own-delete own org | Select/insert/update/own-delete own org | Select/insert/update/delete own org | Full |
| `sia_stripe_entitlements` | Select own org (**read-only**) | Select own org (**read-only**) | Select own org (**read-only**) | Select own org (**read-only**) | Full (webhook writer) |

## Principal First-Look Embargo Logic

High-conviction signals (`signal_score >= 85`) are embargoed before non-principal users can see them:

1. `public.sia_compute_embargo(p_score smallint, p_org_hours smallint, p_detected_at timestamptz default now())` returns:
   - `p_detected_at + make_interval(hours => p_org_hours)` when `p_score >= 85`
   - `p_detected_at` (no embargo) when `p_score < 85`
2. On `INSERT` (when `embargo_until IS NULL`) or when `signal_score`/`detected_at` changes on `UPDATE`, trigger `sia_signals_stamp_embargo` automatically stamps `embargo_until` using `max(organizations.principal_first_look_hours)` (defaulting to `24` if no org exists).
3. The RLS policy `sia_signals_select_member` grants visibility to authenticated org members when:
   ```sql
   now() >= embargo_until OR public.current_role_in_org() = 'principal'
   ```

## Sync Worker Upsert Contract (Python)

The Python ingestion / signal worker connects using the Supabase **`service_role`** key and performs **at-least-once safe upserts** keyed on `dedupe_key`:

- `sia_daily_sales`: `ON CONFLICT (dedupe_key) DO UPDATE SET ... last_synced_at = now()` (preserve `first_seen_at`).
- `sia_signals`: `ON CONFLICT (dedupe_key) DO UPDATE SET ...` (pass `embargo_until = null` on insert to let the DB trigger stamp it, or compute via `sia_compute_embargo`).
- `connector_health_logs`: append-only `INSERT` per connector run.

## Applying & Testing

### With Supabase CLI
```bash
# Link or start local Supabase, then push migrations
supabase db push
```
*(If using `supabase/migrations/`, copy or symlink `packages/db/migrations/001_sia_core_schema.sql` into `supabase/migrations/`.)*

### With `psql`
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/migrations/001_sia_core_schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/migrations/002_sia_ops_and_deals.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/seed/dev_seed.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/tests/rls_smoke.sql
```
