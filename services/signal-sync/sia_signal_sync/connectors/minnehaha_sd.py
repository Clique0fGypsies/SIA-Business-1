"""Minnehaha County / City of Sioux Falls, SD (FIPS 46099) — Live Commercial Building Permits."""

from __future__ import annotations

import datetime
from typing import List, Optional, Tuple

from ..models import ConnectorHealthLog, SignalRecord, make_dedupe_key
from ..scoring import SignalInputs, compute_signal_score
from .base import ArcGISConnectorBase, epoch_ms_to_iso_date, extract_wgs84_point


class SiouxFallsCommercialPermitsConnector(ArcGISConnectorBase):
    """
    Polls City of Sioux Falls `Data/Community/MapServer/3` (Building Permits).
    Live unauthenticated endpoint updated daily/weekly; filters Commercial Building
    permits with valuation >= $100,000 and emits deterministic SIA Signal records.
    """

    connector_id = "minnehaha_sd_permits"
    county_fips = "46099"
    county_name = "Minnehaha County (Sioux Falls)"
    state_code = "SD"
    layer_url = "https://gis.siouxfalls.gov/arcgis/rest/services/Data/Community/MapServer/3"
    expected_fields = [
        "PERMITNUMBER",
        "MAINADDRESS",
        "PERMITTYPE",
        "WORKCLASS",
        "PERMITSTATUS",
        "ISSUEDATE",
        "VALUATION",
    ]

    def fetch_commercial_permits(
        self,
        since_date: Optional[datetime.date] = None,
        min_valuation: float = 100_000.0,
        limit: int = 30,
    ) -> Tuple[List[SignalRecord], ConnectorHealthLog]:
        where_parts = [
            "PERMITTYPE LIKE '%Commercial%'",
            f"VALUATION >= {float(min_valuation):.0f}",
        ]
        if since_date is not None:
            where_parts.append(f"ISSUEDATE >= DATE '{since_date.isoformat()}'")
        where = " AND ".join(where_parts)

        features, health = self.check_schema_and_fetch(
            where=where,
            out_fields=(
                "OBJECTID,PERMITNUMBER,MAINADDRESS,PERMITTYPE,WORKCLASS,"
                "PERMITSTATUS,APPLYDATE,ISSUEDATE,VALUATION,contractor_name"
            ),
            order_by="ISSUEDATE DESC",
            limit=limit,
            return_geometry=True,
        )
        if health.status != "ok":
            return [], health

        signals: List[SignalRecord] = []
        seen_addr_val = set()
        for feat in features:
            attrs = feat.get("attributes") or {}
            lat, lon = extract_wgs84_point(feat.get("geometry"))
            permit_no = str(attrs.get("PERMITNUMBER") or attrs.get("OBJECTID") or "").strip()
            addr = (attrs.get("MAINADDRESS") or "").strip() or None
            val = float(attrs.get("VALUATION") or 0.0)
            issue_date = epoch_ms_to_iso_date(attrs.get("ISSUEDATE"))
            workclass = (attrs.get("WORKCLASS") or "").strip()
            contractor = (attrs.get("contractor_name") or "").strip() or None

            # Deduplicate sub-permits (plumbing/electrical/mechanical) sharing identical address+valuation+issue_date
            cluster_key = (addr, round(val), issue_date)
            if cluster_key in seen_addr_val:
                continue
            seen_addr_val.add(cluster_key)

            score, components = compute_signal_score(
                SignalInputs(
                    permit_valuation_usd=val,
                    is_commercial_asset=True,
                )
            )
            components["permit_number"] = permit_no
            components["workclass"] = workclass
            components["issue_date"] = issue_date
            if contractor:
                components["contractor_name"] = contractor

            summary = (
                f"Sioux Falls Commercial Permit {permit_no} (${val:,.0f}, {workclass or 'Commercial'}) "
                f"issued {issue_date or 'N/A'} at {addr or 'Unknown Address'}"
            )
            signals.append(
                SignalRecord(
                    county_fips=self.county_fips,
                    parcel_id=None,
                    address=addr,
                    lat=lat,
                    lon=lon,
                    signal_type="permit",
                    signal_score=score,
                    score_components=components,
                    trigger_summary=summary,
                    source_url=self.layer_url,
                    dedupe_key=make_dedupe_key(self.county_fips, "sf_permit", permit_no, issue_date),
                )
            )
        return signals, health


def minnehaha_sales_unavailable_health() -> ConnectorHealthLog:
    """Honest coverage status: no unauthenticated public sales-price REST feed in Minnehaha County."""
    return ConnectorHealthLog(
        connector_id="minnehaha_sd_sales",
        county_fips="46099",
        state="SD",
        status="gated_excluded",
        circuit_state="closed",
        rows_fetched=0,
        error=(
            "No unauthenticated public ArcGIS REST sales-price layer exposed. "
            "Sioux Falls GIS publishes Parcels & Building Permits only; MinnEmap viewer "
            "does not expose an unauthenticated bulk sales endpoint."
        ),
    )
