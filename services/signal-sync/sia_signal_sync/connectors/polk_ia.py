"""Polk County / City of Des Moines, IA (FIPS 19153) — Honest WAF-gated audit & public zoning check."""

from __future__ import annotations

import time
from typing import Optional

import requests

from ..circuit_breaker import SchemaDriftCircuitBreaker
from ..models import ConnectorHealthLog
from .base import DEFAULT_TIMEOUT, USER_AGENT, ArcGISConnectorBase


class PolkCountyAssessorAuditConnector:
    """
    Audits Polk County GIS / Assessor endpoints (`maps.polkcountyiowa.gov` & `assess.co.polk.ia.us`).
    Both endpoints are fronted by Akamai WAF returning HTTP 403 Access Denied to automated clients.
    SIA NEVER bypasses WAFs, CAPTCHAs, or anti-bot gates: this connector records `gated_excluded`.
    """

    connector_id = "polk_ia_assessor_sales"
    county_fips = "19153"
    county_name = "Polk County (Des Moines)"
    state_code = "IA"
    probe_url = "https://www.assess.co.polk.ia.us/info/web/exports/"

    def __init__(self, session: Optional[requests.Session] = None, timeout: int = DEFAULT_TIMEOUT) -> None:
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self.timeout = timeout

    def audit_access(self) -> ConnectorHealthLog:
        t0 = time.monotonic()
        try:
            resp = self.session.get(self.probe_url, timeout=self.timeout)
            latency = int((time.monotonic() - t0) * 1000)
            if resp.status_code in (401, 403):
                return ConnectorHealthLog(
                    connector_id=self.connector_id,
                    county_fips=self.county_fips,
                    state=self.state_code,
                    status="gated_excluded",
                    circuit_state="closed",
                    rows_fetched=0,
                    http_status=resp.status_code,
                    latency_ms=latency,
                    error=(
                        f"Polk County GIS/Assessor returned HTTP {resp.status_code} (Akamai WAF / "
                        "anti-bot gate). Strictly excluded — zero bypass attempted."
                    ),
                )
            return ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=self.county_fips,
                state=self.state_code,
                status="degraded",
                circuit_state="closed",
                rows_fetched=0,
                http_status=resp.status_code,
                latency_ms=latency,
                error="Polk County endpoint reachable but requires manual schema onboarding",
            )
        except Exception as exc:
            return ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=self.county_fips,
                state=self.state_code,
                status="gated_excluded",
                circuit_state="closed",
                rows_fetched=0,
                latency_ms=int((time.monotonic() - t0) * 1000),
                error=f"Polk County endpoint unreachable/gated: {exc}",
            )


class DesMoinesPublicZoningConnector(ArcGISConnectorBase):
    """Verifies City of Des Moines public AGOL Zoning layer (non-gated baseline)."""

    connector_id = "polk_ia_dsm_zoning"
    county_fips = "19153"
    county_name = "City of Des Moines (Polk County)"
    state_code = "IA"
    layer_url = (
        "https://services.arcgis.com/HT7H9QGiZQoRJDpJ/arcgis/rest/services/"
        "Zoning_Districts_view/FeatureServer/0"
    )
    expected_fields = ["OBJECTID"]

    def check_health(self) -> ConnectorHealthLog:
        _, health = self.check_schema_and_fetch(where="1=1", out_fields="OBJECTID", limit=1, return_geometry=False)
        return health
