"""Base ArcGIS REST connector with schema-drift circuit breaker and honest gating enforcement."""

from __future__ import annotations

import datetime
import time
from typing import Any, Dict, List, Optional, Tuple

import requests

from ..circuit_breaker import SchemaDriftCircuitBreaker
from ..models import ConnectorHealthLog

USER_AGENT = "SIA-Signal/0.1 (Select Intelligence Analytics; public-records sync)"
DEFAULT_TIMEOUT = 25


def epoch_ms_to_iso_date(ms: Any) -> Optional[str]:
    """Convert ArcGIS epoch-milliseconds timestamp to YYYY-MM-DD (UTC)."""
    if ms is None or ms == "":
        return None
    try:
        val = float(ms)
        # Guard against bogus negative or far-future dates
        dt = datetime.datetime.fromtimestamp(val / 1000.0, tz=datetime.timezone.utc)
        if 1900 <= dt.year <= 2100:
            return dt.strftime("%Y-%m-%d")
    except (ValueError, TypeError, OSError, OverflowError):
        return None
    return None


def compute_lag_days(sale_date: Optional[str], recorded_date: Optional[str]) -> Optional[int]:
    """Compute integer days between sale_date and recorded_date (non-negative)."""
    if not sale_date or not recorded_date:
        return None
    try:
        d1 = datetime.date.fromisoformat(sale_date)
        d2 = datetime.date.fromisoformat(recorded_date)
        diff = (d2 - d1).days
        return diff if diff >= 0 else 0
    except ValueError:
        return None


def extract_wgs84_point(geometry: Optional[Dict[str, Any]]) -> Tuple[Optional[float], Optional[float]]:
    """Extract (lat, lon) from an ArcGIS point or polygon centroid."""
    if not geometry:
        return None, None
    if "x" in geometry and "y" in geometry:
        try:
            lon = float(geometry["x"])
            lat = float(geometry["y"])
            if -180 <= lon <= 180 and -90 <= lat <= 90:
                return lat, lon
        except (TypeError, ValueError):
            return None, None
    rings = geometry.get("rings")
    if rings and rings[0]:
        pts = rings[0]
        try:
            lon = sum(float(p[0]) for p in pts) / len(pts)
            lat = sum(float(p[1]) for p in pts) / len(pts)
            if -180 <= lon <= 180 and -90 <= lat <= 90:
                return lat, lon
        except (TypeError, ValueError, ZeroDivisionError):
            return None, None
    return None, None


class ArcGISConnectorBase:
    """
    Base class for unauthenticated public ArcGIS REST MapServer / FeatureServer layers.
    Strictly respects HTTP 401/403/499 (never bypasses auth, tokens, CAPTCHAs, or WAFs).
    """

    connector_id: str = "arcgis_base"
    county_fips: str = "00000"
    county_name: str = "Unknown"
    state_code: str = "XX"
    layer_url: str = ""
    expected_fields: List[str] = []

    def __init__(
        self,
        breaker: Optional[SchemaDriftCircuitBreaker] = None,
        session: Optional[requests.Session] = None,
        timeout: int = DEFAULT_TIMEOUT,
    ) -> None:
        self.breaker = breaker or SchemaDriftCircuitBreaker()
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self.timeout = timeout

    def check_schema_and_fetch(
        self,
        where: str = "1=1",
        out_fields: str = "*",
        order_by: Optional[str] = None,
        limit: int = 50,
        return_geometry: bool = True,
    ) -> Tuple[List[Dict[str, Any]], ConnectorHealthLog]:
        """
        1. Verify circuit breaker allows request.
        2. Fetch layer metadata (`?f=json`) and validate required fields (schema-drift check).
        3. Execute `/query` with `outSR=4326` and return `(features, health_log)`.
        """
        if not self.breaker.allow_request(self.connector_id):
            cs = self.breaker.get_state(self.connector_id)
            return [], ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=self.county_fips,
                state=self.state_code,
                status="circuit_open",
                circuit_state=cs.state,
                expected_fields=list(self.expected_fields),
                error=cs.last_error or "Circuit breaker open",
            )

        t0 = time.monotonic()
        try:
            meta_resp = self.session.get(
                self.layer_url, params={"f": "json"}, timeout=self.timeout
            )
            http_status = meta_resp.status_code
            if http_status in (401, 403):
                return [], ConnectorHealthLog(
                    connector_id=self.connector_id,
                    county_fips=self.county_fips,
                    state=self.state_code,
                    status="gated_excluded",
                    circuit_state=self.breaker.get_state(self.connector_id).state,
                    expected_fields=list(self.expected_fields),
                    http_status=http_status,
                    latency_ms=int((time.monotonic() - t0) * 1000),
                    error=f"Upstream returned HTTP {http_status} (gated/WAF — excluded, no bypass)",
                )
            meta_resp.raise_for_status()
            meta = meta_resp.json()
            if "error" in meta:
                err_code = meta["error"].get("code")
                err_msg = meta["error"].get("message", "ArcGIS error")
                if err_code in (498, 499, 401, 403):
                    return [], ConnectorHealthLog(
                        connector_id=self.connector_id,
                        county_fips=self.county_fips,
                        state=self.state_code,
                        status="gated_excluded",
                        circuit_state=self.breaker.get_state(self.connector_id).state,
                        expected_fields=list(self.expected_fields),
                        http_status=err_code,
                        latency_ms=int((time.monotonic() - t0) * 1000),
                        error=f"ArcGIS error {err_code}: {err_msg} (token/auth required — excluded)",
                    )
                self.breaker.record_failure(self.connector_id, f"ArcGIS error {err_code}: {err_msg}")
                return [], ConnectorHealthLog(
                    connector_id=self.connector_id,
                    county_fips=self.county_fips,
                    state=self.state_code,
                    status="degraded",
                    circuit_state=self.breaker.get_state(self.connector_id).state,
                    expected_fields=list(self.expected_fields),
                    http_status=err_code,
                    latency_ms=int((time.monotonic() - t0) * 1000),
                    error=err_msg,
                )

            observed_fields = [f["name"] for f in meta.get("fields", []) if isinstance(f, dict) and "name" in f]
            is_valid, missing = self.breaker.validate_schema(
                self.connector_id, self.expected_fields, observed_fields
            )
            if not is_valid:
                cs = self.breaker.get_state(self.connector_id)
                return [], ConnectorHealthLog(
                    connector_id=self.connector_id,
                    county_fips=self.county_fips,
                    state=self.state_code,
                    status="schema_drift",
                    circuit_state=cs.state,
                    expected_fields=list(self.expected_fields),
                    missing_fields=missing,
                    http_status=http_status,
                    latency_ms=int((time.monotonic() - t0) * 1000),
                    error=f"Missing required fields: {missing}",
                )

            q_params: Dict[str, Any] = {
                "where": where,
                "outFields": out_fields,
                "resultRecordCount": limit,
                "returnGeometry": "true" if return_geometry else "false",
                "f": "json",
            }
            if return_geometry:
                q_params["outSR"] = "4326"
            if order_by:
                q_params["orderByFields"] = order_by

            q_resp = self.session.get(
                f"{self.layer_url}/query", params=q_params, timeout=self.timeout
            )
            q_resp.raise_for_status()
            q_data = q_resp.json()
            if "error" in q_data:
                err_msg = q_data["error"].get("message", "Query error")
                self.breaker.record_failure(self.connector_id, err_msg)
                return [], ConnectorHealthLog(
                    connector_id=self.connector_id,
                    county_fips=self.county_fips,
                    state=self.state_code,
                    status="degraded",
                    circuit_state=self.breaker.get_state(self.connector_id).state,
                    expected_fields=list(self.expected_fields),
                    http_status=q_resp.status_code,
                    latency_ms=int((time.monotonic() - t0) * 1000),
                    error=err_msg,
                )

            features = q_data.get("features", [])
            cs = self.breaker.record_success(self.connector_id)
            return features, ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=self.county_fips,
                state=self.state_code,
                status="ok",
                circuit_state=cs.state,
                rows_fetched=len(features),
                expected_fields=list(self.expected_fields),
                http_status=q_resp.status_code,
                latency_ms=int((time.monotonic() - t0) * 1000),
            )
        except Exception as exc:
            cs = self.breaker.record_failure(self.connector_id, str(exc))
            return [], ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=self.county_fips,
                state=self.state_code,
                status="circuit_open" if cs.state == "open" else "degraded",
                circuit_state=cs.state,
                expected_fields=list(self.expected_fields),
                latency_ms=int((time.monotonic() - t0) * 1000),
                error=str(exc),
            )
