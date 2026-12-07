# Select Intelligence Analytics (SIA) — Signal Beachhead County Coverage Matrix

- **Generated (UTC):** `2026-12-06T22:36:07.965505+00:00`
- **Compliance Policy:** Strictly public, unauthenticated ArcGIS REST / government APIs only. **Zero** CAPTCHA solving, login bypass, token theft, or WAF evasion. Gated feeds are explicitly marked `gated_excluded`.

## 1. Beachhead Jurisdiction Coverage (6 Counties / 5 Metros)

| Metro / County | FIPS | Commercial Sales Feed (24h Poller) | Commercial Parcels / Assessments | Commercial Permits (>$100k) | Honest Coverage & Upstream Lag Notes |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **Lincoln — Lancaster County, NE** | `31109` | **LIVE (`ok`)** — `PropertySales/MapServer/0` (15 commercial sales fetched; latest recorded `2026-09-30`; avg sale-to-record lag `5.9d`) | Included (`AssdValue`, `SaleRatioTotalValue` on sales layer) | Not exposed on public `BuildingSafety` REST folder | Best live commercial sales feed in beachhead. Includes `Grantor`, `Grantee`, `SalePrice`, `SaleValidityCode`, and WGS84 geometry. Upstream GIS publish cadence lags recording date by ~45-70 days. |
| **Omaha — Douglas County, NE** | `31055` | **GATED (`gated_excluded`)** — AGOL sales returns `499 Token Required`; Beacon & LandmarkWeb are interactive portals (excluded) | **LIVE (`ok`)** — `dcgis.org` `SmartGov_Parcels/MapServer/0` (`TOTAL_VALU`, `CHG_DATE`, `BLDG_SF`) | `Active_Permits_CCSM` contains test/utility points only (no commercial valuation feed) | Parcel assessments & ownership changes are live and unauthenticated. Commercial deed/sale transfers require a licensed county bulk extract or commercial aggregator (e.g., ATTOM/CoreLogic) rather than scraping. |
| **Omaha South — Sarpy County, NE** | `31153` | **STALE ARCHIVE (`degraded`)** — `Cadastral/DataTables/MapServer/1` is public but frozen at `2021-11-15`; AGOL sales returns `499` | **LIVE (`ok`)** — `LandRecordsSearch/MapServer/5` (`CNTASSDVAL`, `LASTUPDATE` fresh within days) | Not exposed in public REST services | Tax Parcels layer is refreshed near-daily (`LASTUPDATE`). Sales table is explicitly flagged `degraded` so stale 2021 transfers are never surfaced as 24h live sales. |
| **Council Bluffs — Pottawattamie County, IA** | `19155` | **PARTIAL (`ok`)** — `PublicData_Assessor_Sale/FeatureServer/0` is live (latest `2026-11-13`), **but `CLASSCODE` contains `RESIDENTIAL` only** | **LIVE (`ok`)** — `PublicData_Parcels/FeatureServer/0` (includes Commercial parcels & `TOTALVALUE`) | `Assessor/` & `CouncilBluffs/` REST folders return `499 Token Required` (excluded) | Residential transfers are live; commercial sales are NOT published in the unauthenticated `PublicData_Assessor_Sale` layer and are excluded from commercial `sia_comps` auto-enrichment. |
| **Sioux Falls — Minnehaha County, SD** | `46099` | **UNAVAILABLE (`gated_excluded`)** — No unauthenticated REST sales-price layer (MinnEmap viewer only) | **LIVE** — `gis.siouxfalls.gov` `Data/Property/MapServer/1` (Parcels/Owners) | **LIVE (`ok`)** — `Data/Community/MapServer/3` (6 commercial permits >= $100k; refreshed within days) | Strongest live commercial building-permit signal feed in the beachhead (`VALUATION`, `ISSUEDATE`, `WORKCLASS`, `contractor_name`, WGS84 points). |
| **Des Moines — Polk County, IA** | `19153` | **GATED (`degraded`)** — `maps.polkcountyiowa.gov` & `assess.co.polk.ia.us` return HTTP `403 Access Denied` (Akamai WAF) | **GATED (`403`)** on County Assessor; City of Des Moines AGOL `Zoning_Districts_view` is **LIVE (`ok`)** | Not exposed on `data.dsm.city` open hub | Polk County Assessor/GIS is strictly `gated_excluded` (zero WAF bypass). Requires formal county bulk data request or licensed feed for Phase 2. |

## 2. National Debt-Maturity & Macro Enrichment Feeds

| Source | Status | Coverage & Notes |
| :--- | :---: | :--- |
| **SEC EDGAR Form ABS-EE (CMBS Conduit Watchlist)** | `ok` | Live query via `efts.sec.gov/LATEST/search-index` (7 maturing CMBS conduit trusts flagged within <=24 months of estimated balloon maturity). |
| **U.S. Treasury Daily Yield Curve & NY Fed SOFR** | `VERIFIED` | 10Y UST: `5.08%`, 5Y UST: `4.92%`, SOFR: `3.93%`, EFFR: `3.89%` (via `fetch_cre_public_data.py`). |
| **FEMA NFHL Flood Zone Enrichment** | `VERIFIED` | Live point-in-polygon flood-zone check (`hazards.fema.gov`) run on `5` sample geocoded sales. |

## 3. Connector Health Telemetry (Last Run)

| Connector ID | FIPS | Status | Circuit | Rows | HTTP | Latency (ms) | Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `lancaster_ne_sales` | `31109` | `ok` | `closed` | 15 | 200 | 452 |  |
| `pottawattamie_ia_sales` | `19155` | `ok` | `closed` | 10 | 200 | 282 |  |
| `pottawattamie_ia_parcels` | `19155` | `ok` | `closed` | 0 | 200 | 217 |  |
| `sarpy_ne_parcels` | `31153` | `ok` | `closed` | 10 | 200 | 391 |  |
| `sarpy_ne_sales_table` | `31153` | `degraded` | `closed` | 3 | 200 | 546 | Upstream sales table stale: latest Sale_date is 2021-11-15 (1847 days old) |
| `douglas_ne_parcels` | `31055` | `ok` | `closed` | 10 | 200 | 1078 |  |
| `douglas_ne_sales` | `31055` | `gated_excluded` | `closed` | 0 | 499 | - | No unauthenticated public sales REST feed. AGOL Douglas_Parcel_Sales_RES returns 499 Token Required; Beacon/La |
| `minnehaha_sd_permits` | `46099` | `ok` | `closed` | 15 | 200 | 390 |  |
| `minnehaha_sd_sales` | `46099` | `gated_excluded` | `closed` | 0 | - | - | No unauthenticated public ArcGIS REST sales-price layer exposed. Sioux Falls GIS publishes Parcels & Building  |
| `polk_ia_assessor_sales` | `19153` | `degraded` | `closed` | 0 | 200 | 545 | Polk County endpoint reachable but requires manual schema onboarding |
| `polk_ia_dsm_zoning` | `19153` | `ok` | `closed` | 1 | 200 | 250 |  |
| `sec_edgar_absee_cmbs` | `US` | `ok` | `closed` | 7 | 200 | 219 |  |
