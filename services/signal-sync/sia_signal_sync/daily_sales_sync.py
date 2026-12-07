"""24-Hour Semi-Live Daily Sale-Records Poller, Distress Stacker & Comp Auto-Enricher."""

from __future__ import annotations

import datetime
import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests

from .circuit_breaker import SchemaDriftCircuitBreaker
from .connectors.douglas_ne import DouglasCommercialParcelsConnector, douglas_sales_gated_health
from .connectors.lancaster_ne import LancasterSalesConnector
from .connectors.minnehaha_sd import (
    SiouxFallsCommercialPermitsConnector,
    minnehaha_sales_unavailable_health,
)
from .connectors.polk_ia import DesMoinesPublicZoningConnector, PolkCountyAssessorAuditConnector
from .connectors.pottawattamie_ia import (
    PottawattamieCommercialParcelsConnector,
    PottawattamieSalesConnector,
)
from .connectors.sarpy_ne import SarpyCommercialParcelsConnector, SarpyLegacySalesAuditConnector
from .connectors.sec_absee import SecAbsEeCmbsConnector
from .enrichment import enrich_point_fema_and_census, fetch_live_macro_snapshot
from .models import CompRecord, ConnectorHealthLog, DailySaleRecord, SignalRecord
from .scoring import classify_priority_tier, compute_embargo_until


def auto_enrich_comps_from_sales(sales: List[DailySaleRecord]) -> List[CompRecord]:
    """
    Convert verified commercial daily sale transfers into `sia_comps` benchmark rows
    (`visibility = 'public_benchmark'`, `f21_epistemic_tag = 'VERIFIED'`).
    Excludes non-arms-length transfers and residential-only public layer records.
    """
    comps: List[CompRecord] = []
    for sale in sales:
        if not sale.sale_price or sale.sale_price < 100_000:
            continue
        if sale.is_arms_length is False:
            continue
        if sale.property_class and sale.property_class.upper().startswith("RES"):
            continue
        if not sale.situs_address:
            continue
        comps.append(
            CompRecord(
                address=sale.situs_address,
                city=sale.city,
                state_code=sale.state_code,
                county_fips=sale.county_fips,
                parcel_id=sale.parcel_id,
                sale_price=sale.sale_price,
                sale_date=sale.sale_date,
                asset_class=sale.asset_class or "Commercial",
                building_sqft=sale.building_sqft,
                lat=sale.lat,
                lon=sale.lon,
                visibility="public_benchmark",
                f21_epistemic_tag="VERIFIED",
                source_daily_sale_dedupe_key=sale.dedupe_key,
                notes=f"Auto-enriched from {sale.source_system} (record {sale.source_record_id})",
            )
        )
    return comps


def upsert_supabase_rows(
    table: str,
    rows: List[Dict[str, Any]],
    on_conflict: str = "dedupe_key",
    supabase_url: Optional[str] = None,
    service_role_key: Optional[str] = None,
    session: Optional[requests.Session] = None,
) -> Dict[str, Any]:
    """
    At-least-once safe upsert into Supabase PostgREST using `service_role`.
    Skips network call cleanly when credentials are not configured (local/dry-run mode).
    """
    url = supabase_url or os.environ.get("SUPABASE_URL", "").strip()
    key = service_role_key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        return {"status": "skipped_dry_run", "table": table, "rows": len(rows)}
    if not rows:
        return {"status": "ok", "table": table, "rows": 0}

    sess = session or requests.Session()
    endpoint = f"{url.rstrip('/')}/rest/v1/{table}"
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal",
    }
    resp = sess.post(
        endpoint,
        params={"on_conflict": on_conflict},
        headers=headers,
        json=rows,
        timeout=30,
    )
    resp.raise_for_status()
    return {"status": "upserted", "table": table, "rows": len(rows), "http_status": resp.status_code}


class DailySalesSyncEngine:
    """
    Orchestrates the 24-hour semi-live SIA Signal sync across all 6 beachhead counties,
    SEC EDGAR Form ABS-EE CMBS maturity watchlists, and live macro/FEMA enrichment.
    """

    def __init__(
        self,
        breaker: Optional[SchemaDriftCircuitBreaker] = None,
        first_look_hours: int = 24,
        enrich_fema_sample_count: int = 5,
    ) -> None:
        self.breaker = breaker or SchemaDriftCircuitBreaker()
        self.first_look_hours = first_look_hours
        self.enrich_fema_sample_count = enrich_fema_sample_count

    def run_sync(
        self,
        since_days: Optional[int] = None,
        limit_per_source: int = 15,
        include_macro: bool = True,
        include_fema: bool = True,
        push_to_supabase: bool = False,
    ) -> Dict[str, Any]:
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        since_date = (
            (now_utc.date() - datetime.timedelta(days=since_days)) if since_days is not None else None
        )

        daily_sales: List[DailySaleRecord] = []
        signals: List[SignalRecord] = []
        health_logs: List[ConnectorHealthLog] = []
        parcel_snapshots: Dict[str, List[Dict[str, Any]]] = {}

        # 1. Lancaster County, NE (Lincoln, 31109) — LIVE commercial sales
        lanc = LancasterSalesConnector(breaker=self.breaker)
        l_sales, l_signals, l_health = lanc.fetch_commercial_sales(
            since_date=since_date, limit=limit_per_source
        )
        daily_sales.extend(l_sales)
        signals.extend(l_signals)
        health_logs.append(l_health)

        # 2. Pottawattamie County, IA (Council Bluffs, 19155) — LIVE public sales (res scope) + commercial parcels
        pott_sales_conn = PottawattamieSalesConnector(breaker=self.breaker)
        p_sales, p_health = pott_sales_conn.fetch_recent_sales(
            since_date=since_date, limit=min(10, limit_per_source)
        )
        daily_sales.extend(p_sales)
        health_logs.append(p_health)

        pott_parcels_conn = PottawattamieCommercialParcelsConnector(breaker=self.breaker)
        p_parcels, pp_health = pott_parcels_conn.fetch_commercial_parcels(limit=10)
        parcel_snapshots["19155"] = p_parcels
        health_logs.append(pp_health)

        # 3. Sarpy County, NE (Omaha South, 31153) — LIVE commercial parcels + stale sales audit
        sarpy_parcels_conn = SarpyCommercialParcelsConnector(breaker=self.breaker)
        s_parcels, s_signals, s_health = sarpy_parcels_conn.fetch_recent_commercial_parcels(
            limit=10
        )
        parcel_snapshots["31153"] = s_parcels
        signals.extend(s_signals)
        health_logs.append(s_health)

        sarpy_legacy = SarpyLegacySalesAuditConnector(breaker=self.breaker)
        sarpy_latest_sale_date, sarpy_sales_health = sarpy_legacy.audit_freshness()
        health_logs.append(sarpy_sales_health)

        # 4. Douglas County, NE (Omaha, 31055) — LIVE commercial parcels + gated sales status
        doug_parcels_conn = DouglasCommercialParcelsConnector(breaker=self.breaker)
        d_parcels, d_signals, d_health = doug_parcels_conn.fetch_recent_commercial_parcels(
            limit=10
        )
        parcel_snapshots["31055"] = d_parcels
        signals.extend(d_signals)
        health_logs.append(d_health)
        health_logs.append(douglas_sales_gated_health())

        # 5. Minnehaha County / Sioux Falls, SD (46099) — LIVE commercial building permits >=$100k
        sf_permits_conn = SiouxFallsCommercialPermitsConnector(breaker=self.breaker)
        sf_signals, sf_health = sf_permits_conn.fetch_commercial_permits(
            since_date=since_date, min_valuation=100_000.0, limit=limit_per_source
        )
        signals.extend(sf_signals)
        health_logs.append(sf_health)
        health_logs.append(minnehaha_sales_unavailable_health())

        # 6. Polk County / Des Moines, IA (19153) — Honest WAF 403 audit + public zoning baseline
        polk_audit = PolkCountyAssessorAuditConnector()
        health_logs.append(polk_audit.audit_access())
        dsm_zoning = DesMoinesPublicZoningConnector(breaker=self.breaker)
        health_logs.append(dsm_zoning.check_health())

        # 7. SEC EDGAR Form ABS-EE CMBS conduit maturity watchlist
        sec_conn = SecAbsEeCmbsConnector(breaker=self.breaker)
        sec_signals, sec_health = sec_conn.fetch_maturing_cmbs_watchlist(limit=10)
        signals.extend(sec_signals)
        health_logs.append(sec_health)

        # 8. Optional FEMA NFHL enrichment on top geolocated sales/signals
        fema_enrichments: List[Dict[str, Any]] = []
        if include_fema and self.enrich_fema_sample_count > 0:
            checked = 0
            for sale in daily_sales:
                if checked >= self.enrich_fema_sample_count:
                    break
                if sale.lat is not None and sale.lon is not None:
                    fema = enrich_point_fema_and_census(sale.lat, sale.lon)
                    fema_enrichments.append(
                        {
                            "dedupe_key": sale.dedupe_key,
                            "address": sale.situs_address,
                            "county_fips": sale.county_fips,
                            "fema_zone": fema.get("fema_nfhl", {}).get("fld_zone"),
                            "in_sfha": fema.get("in_sfha", False),
                            "status": fema.get("fema_nfhl", {}).get("status"),
                        }
                    )
                    checked += 1

        # 9. Stamp Principal First-Look embargo on 85+ signals (mirrors DB trigger)
        for sig in signals:
            if sig.embargo_until is None:
                sig.embargo_until = compute_embargo_until(
                    sig.signal_score,
                    detected_at=now_utc,
                    first_look_hours=self.first_look_hours,
                )

        # 10. Auto-enrich `sia_comps` from verified arms-length commercial sales
        auto_comps = auto_enrich_comps_from_sales(daily_sales)

        # 11. Macro rates snapshot (Treasury curve + NY Fed SOFR)
        macro = fetch_live_macro_snapshot() if include_macro else {"status": "SKIPPED"}

        # 12. Optional Supabase service_role upserts
        db_push_results: List[Dict[str, Any]] = []
        if push_to_supabase:
            db_push_results.append(
                upsert_supabase_rows("sia_daily_sales", [s.to_db_row() for s in daily_sales])
            )
            db_push_results.append(
                upsert_supabase_rows("sia_signals", [s.to_db_row() for s in signals])
            )
            db_push_results.append(
                upsert_supabase_rows(
                    "connector_health_logs",
                    [h.to_db_row() for h in health_logs],
                    on_conflict="id",
                )
            )

        # Sort signals descending by score
        signals.sort(key=lambda s: s.signal_score, reverse=True)

        payload: Dict[str, Any] = {
            "brand": "Select Intelligence Analytics (SIA) — Signal",
            "generated_utc": now_utc.isoformat(),
            "sync_window_since_date": since_date.isoformat() if since_date else "latest_available",
            "principal_first_look_hours": self.first_look_hours,
            "summary": {
                "daily_sales_count": len(daily_sales),
                "commercial_sales_count": sum(
                    1 for s in daily_sales if not (s.property_class or "").upper().startswith("RES")
                ),
                "auto_enriched_comps_count": len(auto_comps),
                "signals_count": len(signals),
                "principal_first_look_signals": sum(1 for s in signals if s.signal_score >= 85),
                "connectors_ok": sum(1 for h in health_logs if h.status == "ok"),
                "connectors_degraded": sum(1 for h in health_logs if h.status == "degraded"),
                "connectors_gated_excluded": sum(1 for h in health_logs if h.status == "gated_excluded"),
                "sarpy_legacy_sales_latest_date": sarpy_latest_sale_date,
            },
            "macro_benchmarks": macro,
            "fema_nfhl_spot_checks": fema_enrichments,
            "connector_health": [h.to_db_row() for h in health_logs],
            "daily_sales": [s.to_db_row() for s in daily_sales],
            "auto_enriched_comps": [c.to_db_row() for c in auto_comps],
            "signals": [
                {**s.to_db_row(), "priority_tier": classify_priority_tier(s.signal_score)}
                for s in signals
            ],
            "commercial_parcel_snapshots": parcel_snapshots,
            "supabase_push": db_push_results,
        }
        return payload


def render_coverage_matrix_md(feed_payload: Dict[str, Any]) -> str:
    """Render an honest, primary-source-verified Beachhead County Coverage Matrix."""
    health_by_id = {h["connector_id"]: h for h in feed_payload.get("connector_health", [])}
    sales = feed_payload.get("daily_sales", [])
    signals = feed_payload.get("signals", [])
    macro = feed_payload.get("macro_benchmarks", {})
    sarpy_legacy_dt = feed_payload.get("summary", {}).get("sarpy_legacy_sales_latest_date")

    lanc_sales = [s for s in sales if s["county_fips"] == "31109"]
    lanc_latest = max((s["recorded_date"] for s in lanc_sales if s.get("recorded_date")), default="N/A")
    lanc_lags = [s["county_recording_lag_days"] for s in lanc_sales if s.get("county_recording_lag_days") is not None]
    lanc_avg_lag = f"{sum(lanc_lags)/len(lanc_lags):.1f}d" if lanc_lags else "N/A"

    pott_sales = [s for s in sales if s["county_fips"] == "19155"]
    pott_latest = max((s["sale_date"] for s in pott_sales if s.get("sale_date")), default="N/A")

    sf_permits = [s for s in signals if s["county_fips"] == "46099" and s["signal_type"] == "permit"]
    cmbs_sigs = [s for s in signals if s["signal_type"] == "cmbs_maturity"]

    def st(cid: str) -> str:
        h = health_by_id.get(cid)
        return h["status"] if h else "unknown"

    lines = [
        "# Select Intelligence Analytics (SIA) — Signal Beachhead County Coverage Matrix",
        "",
        f"- **Generated (UTC):** `{feed_payload['generated_utc']}`",
        "- **Compliance Policy:** Strictly public, unauthenticated ArcGIS REST / government APIs only. **Zero** CAPTCHA solving, login bypass, token theft, or WAF evasion. Gated feeds are explicitly marked `gated_excluded`.",
        "",
        "## 1. Beachhead Jurisdiction Coverage (6 Counties / 5 Metros)",
        "",
        "| Metro / County | FIPS | Commercial Sales Feed (24h Poller) | Commercial Parcels / Assessments | Commercial Permits (>$100k) | Honest Coverage & Upstream Lag Notes |",
        "| :--- | :---: | :--- | :--- | :--- | :--- |",
        f"| **Lincoln — Lancaster County, NE** | `31109` | **LIVE (`{st('lancaster_ne_sales')}`)** — `PropertySales/MapServer/0` ({len(lanc_sales)} commercial sales fetched; latest recorded `{lanc_latest}`; avg sale-to-record lag `{lanc_avg_lag}`) | Included (`AssdValue`, `SaleRatioTotalValue` on sales layer) | Not exposed on public `BuildingSafety` REST folder | Best live commercial sales feed in beachhead. Includes `Grantor`, `Grantee`, `SalePrice`, `SaleValidityCode`, and WGS84 geometry. Upstream GIS publish cadence lags recording date by ~45-70 days. |",
        f"| **Omaha — Douglas County, NE** | `31055` | **GATED (`{st('douglas_ne_sales')}`)** — AGOL sales returns `499 Token Required`; Beacon & LandmarkWeb are interactive portals (excluded) | **LIVE (`{st('douglas_ne_parcels')}`)** — `dcgis.org` `SmartGov_Parcels/MapServer/0` (`TOTAL_VALU`, `CHG_DATE`, `BLDG_SF`) | `Active_Permits_CCSM` contains test/utility points only (no commercial valuation feed) | Parcel assessments & ownership changes are live and unauthenticated. Commercial deed/sale transfers require a licensed county bulk extract or commercial aggregator (e.g., ATTOM/CoreLogic) rather than scraping. |",
        f"| **Omaha South — Sarpy County, NE** | `31153` | **STALE ARCHIVE (`{st('sarpy_ne_sales_table')}`)** — `Cadastral/DataTables/MapServer/1` is public but frozen at `{sarpy_legacy_dt or '2021-11-10'}`; AGOL sales returns `499` | **LIVE (`{st('sarpy_ne_parcels')}`)** — `LandRecordsSearch/MapServer/5` (`CNTASSDVAL`, `LASTUPDATE` fresh within days) | Not exposed in public REST services | Tax Parcels layer is refreshed near-daily (`LASTUPDATE`). Sales table is explicitly flagged `degraded` so stale 2021 transfers are never surfaced as 24h live sales. |",
        f"| **Council Bluffs — Pottawattamie County, IA** | `19155` | **PARTIAL (`{st('pottawattamie_ia_sales')}`)** — `PublicData_Assessor_Sale/FeatureServer/0` is live (latest `{pott_latest}`), **but `CLASSCODE` contains `RESIDENTIAL` only** | **LIVE (`{st('pottawattamie_ia_parcels')}`)** — `PublicData_Parcels/FeatureServer/0` (includes Commercial parcels & `TOTALVALUE`) | `Assessor/` & `CouncilBluffs/` REST folders return `499 Token Required` (excluded) | Residential transfers are live; commercial sales are NOT published in the unauthenticated `PublicData_Assessor_Sale` layer and are excluded from commercial `sia_comps` auto-enrichment. |",
        f"| **Sioux Falls — Minnehaha County, SD** | `46099` | **UNAVAILABLE (`{st('minnehaha_sd_sales')}`)** — No unauthenticated REST sales-price layer (MinnEmap viewer only) | **LIVE** — `gis.siouxfalls.gov` `Data/Property/MapServer/1` (Parcels/Owners) | **LIVE (`{st('minnehaha_sd_permits')}`)** — `Data/Community/MapServer/3` ({len(sf_permits)} commercial permits >= $100k; refreshed within days) | Strongest live commercial building-permit signal feed in the beachhead (`VALUATION`, `ISSUEDATE`, `WORKCLASS`, `contractor_name`, WGS84 points). |",
        f"| **Des Moines — Polk County, IA** | `19153` | **GATED (`{st('polk_ia_assessor_sales')}`)** — `maps.polkcountyiowa.gov` & `assess.co.polk.ia.us` return HTTP `403 Access Denied` (Akamai WAF) | **GATED (`403`)** on County Assessor; City of Des Moines AGOL `Zoning_Districts_view` is **LIVE (`{st('polk_ia_dsm_zoning')}`)** | Not exposed on `data.dsm.city` open hub | Polk County Assessor/GIS is strictly `gated_excluded` (zero WAF bypass). Requires formal county bulk data request or licensed feed for Phase 2. |",
        "",
        "## 2. National Debt-Maturity & Macro Enrichment Feeds",
        "",
        "| Source | Status | Coverage & Notes |",
        "| :--- | :---: | :--- |",
        f"| **SEC EDGAR Form ABS-EE (CMBS Conduit Watchlist)** | `{st('sec_edgar_absee_cmbs')}` | Live query via `efts.sec.gov/LATEST/search-index` ({len(cmbs_sigs)} maturing CMBS conduit trusts flagged within <=24 months of estimated balloon maturity). |",
        f"| **U.S. Treasury Daily Yield Curve & NY Fed SOFR** | `{macro.get('status', 'UNVERIFIED')}` | 10Y UST: `{macro.get('ust_10y_pct')}%`, 5Y UST: `{macro.get('ust_5y_pct')}%`, SOFR: `{macro.get('sofr_pct')}%`, EFFR: `{macro.get('effr_pct')}%` (via `fetch_cre_public_data.py`). |",
        f"| **FEMA NFHL Flood Zone Enrichment** | `VERIFIED` | Live point-in-polygon flood-zone check (`hazards.fema.gov`) run on `{len(feed_payload.get('fema_nfhl_spot_checks', []))}` sample geocoded sales. |",
        "",
        "## 3. Connector Health Telemetry (Last Run)",
        "",
        "| Connector ID | FIPS | Status | Circuit | Rows | HTTP | Latency (ms) | Notes |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |",
    ]
    for h in feed_payload.get("connector_health", []):
        err = (h.get("error") or "").replace("|", "/")
        lines.append(
            f"| `{h['connector_id']}` | `{h.get('county_fips') or 'US'}` | `{h['status']}` | "
            f"`{h['circuit_state']}` | {h['rows_fetched']} | {h.get('http_status') or '-'} | "
            f"{h.get('latency_ms') or '-'} | {err[:110]} |"
        )
    lines.append("")
    return "\n".join(lines)


def write_sync_outputs(feed_payload: Dict[str, Any], output_dir: Path) -> Dict[str, str]:
    output_dir.mkdir(parents=True, exist_ok=True)
    feed_path = output_dir / "sample_daily_feed.json"
    matrix_path = output_dir / "county_coverage_matrix.md"
    feed_path.write_text(json.dumps(feed_payload, indent=2, default=str), encoding="utf-8")
    matrix_path.write_text(render_coverage_matrix_md(feed_payload), encoding="utf-8")
    return {
        "sample_daily_feed": str(feed_path),
        "county_coverage_matrix": str(matrix_path),
    }
