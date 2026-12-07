# Select Intelligence Analytics (SIA) — Signal Sync Engine (`services/signal-sync`)

24-hour semi-live Daily Sale-Records & Distress Signal sync worker for **Select Intelligence Analytics (SIA)**.

## Features
- **Beachhead Public API Connectors (Zero Auth/CAPTCHA/WAF Bypass):**
  - **Lancaster County, NE (Lincoln, `31109`)** — Live commercial sales (`PropertySales/MapServer/0`) with `SaleDate`, `RecordedDate`, `county_recording_lag_days`, arms-length flag, and auto-enrichment into `sia_comps`.
  - **Douglas County, NE (Omaha, `31055`)** — Live commercial parcels (`SmartGov_Parcels/MapServer/0`); sales honestly marked `gated_excluded` (AGOL `499`, interactive portals).
  - **Sarpy County, NE (Omaha South, `31153`)** — Live commercial parcels (`LandRecordsSearch/MapServer/5`); legacy sales table (`DataTables/MapServer/1`) audited and flagged `degraded` (frozen at `2021-11-10`).
  - **Pottawattamie County, IA (Council Bluffs, `19155`)** — Live public sales (`PublicData_Assessor_Sale/FeatureServer/0`, residential-only public scope) + commercial parcels (`PublicData_Parcels/FeatureServer/0`).
  - **Minnehaha County / Sioux Falls, SD (`46099`)** — Live commercial building permits >= `$100,000` (`Data/Community/MapServer/3`).
  - **Polk County / Des Moines, IA (`19153`)** — Honestly marked `gated_excluded` (Akamai WAF HTTP `403` on county assessor/GIS; zero bypass) + live Des Moines public zoning check.
  - **SEC EDGAR Form ABS-EE** — Live CMBS conduit maturing-loan watchlist (`efts.sec.gov/LATEST/search-index`).
- **Macro & Flood Enrichment:** Reuses SIA's `fetch_cre_public_data.py` for live U.S. Treasury Daily Yield Curve, NY Fed SOFR/EFFR, and FEMA NFHL Flood Zones.
- **Deterministic 0–100 SIA Signal Scoring & Principal First-Look Embargo:** Auditable `score_components` JSON + configurable `0h / 24h / 48h` embargo for `85+` signals.
- **Schema-Drift Circuit Breaker:** Pre-flight metadata check on every ArcGIS/EDGAR layer; trips to `open` immediately on missing required columns and logs to `connector_health_logs`.

## Usage

```powershell
# Run live beachhead sync and generate output/sample_daily_feed.json + output/county_coverage_matrix.md
python -m sia_signal_sync.cli sync --output-dir output

# Score an ad-hoc stacked distress signal
python -m sia_signal_sync.cli score --permit-usd 1500000 --assessment-yoy 28 --cmbs-months 9 --fema-sfha

# Run automated unit tests
pytest -v
```
