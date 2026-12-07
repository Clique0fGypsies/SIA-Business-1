"""Sarpy County, NE (Omaha South, FIPS 31153) — Live Tax Parcels + honest stale Sales audit."""

from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional, Tuple

from ..models import ConnectorHealthLog, SignalRecord, make_dedupe_key
from ..scoring import SignalInputs, compute_signal_score
from .base import ArcGISConnectorBase, epoch_ms_to_iso_date, extract_wgs84_point


class SarpyCommercialParcelsConnector(ArcGISConnectorBase):
    """
    Polls Sarpy County `Cadastral/LandRecordsSearch/MapServer/5` (Tax Parcels)
    filtered to commercial parcels ordered by `LASTUPDATE DESC`.
    Detects assessment spikes when a baseline prior-year assessed value map is provided.
    """

    connector_id = "sarpy_ne_parcels"
    county_fips = "31153"
    county_name = "Sarpy County (Omaha South)"
    state_code = "NE"
    layer_url = "https://geodata.sarpy.gov/arcgis/rest/services/Cadastral/LandRecordsSearch/MapServer/5"
    expected_fields = [
        "PARCELID",
        "OWNERNME1",
        "SITEADDRESS",
        "CLASSCD",
        "CLASSDSCRP",
        "CNTASSDVAL",
        "LNDVALUE",
        "IMPVALUE",
        "LASTUPDATE",
    ]

    def fetch_recent_commercial_parcels(
        self,
        since_date: Optional[datetime.date] = None,
        prior_assessments: Optional[Dict[str, float]] = None,
        limit: int = 30,
    ) -> Tuple[List[Dict[str, Any]], List[SignalRecord], ConnectorHealthLog]:
        where_parts = ["(CLASSCD LIKE 'C%' OR CLASSDSCRP LIKE '%Commercial%')", "CNTASSDVAL >= 250000"]
        if since_date is not None:
            where_parts.append(f"LASTUPDATE >= DATE '{since_date.isoformat()}'")
        where = " AND ".join(where_parts)

        features, health = self.check_schema_and_fetch(
            where=where,
            out_fields=(
                "OBJECTID,PARCELID,OWNERNME1,SITEADDRESS,CLASSCD,CLASSDSCRP,"
                "USEDSCRP,LNDVALUE,IMPVALUE,CNTASSDVAL,CNTTXBLVAL,ACREAGE,LASTUPDATE"
            ),
            order_by="LASTUPDATE DESC",
            limit=limit,
            return_geometry=True,
        )
        if health.status != "ok":
            return [], [], health

        parcels: List[Dict[str, Any]] = []
        signals: List[SignalRecord] = []
        prior_map = prior_assessments or {}

        for feat in features:
            attrs = feat.get("attributes") or {}
            lat, lon = extract_wgs84_point(feat.get("geometry"))
            pid = str(attrs.get("PARCELID") or "").strip()
            assd = float(attrs.get("CNTASSDVAL") or 0.0)
            last_upd = epoch_ms_to_iso_date(attrs.get("LASTUPDATE"))
            addr = (attrs.get("SITEADDRESS") or "").strip() or None
            owner = (attrs.get("OWNERNME1") or "").strip() or None

            parcels.append(
                {
                    "county_fips": self.county_fips,
                    "parcel_id": pid,
                    "address": addr,
                    "owner_name": owner,
                    "property_class": attrs.get("CLASSDSCRP"),
                    "assessed_value": assd,
                    "land_value": attrs.get("LNDVALUE"),
                    "improvement_value": attrs.get("IMPVALUE"),
                    "acreage": attrs.get("ACREAGE"),
                    "last_update": last_upd,
                    "lat": lat,
                    "lon": lon,
                }
            )

            prior = prior_map.get(pid)
            if prior and prior > 0 and assd > 0:
                yoy_pct = ((assd - prior) / prior) * 100.0
                if yoy_pct > 15.0:
                    score, components = compute_signal_score(
                        SignalInputs(assessment_yoy_pct=yoy_pct, is_commercial_asset=True)
                    )
                    signals.append(
                        SignalRecord(
                            county_fips=self.county_fips,
                            parcel_id=pid,
                            address=addr,
                            lat=lat,
                            lon=lon,
                            signal_type="assessment_spike",
                            signal_score=score,
                            score_components=components,
                            trigger_summary=(
                                f"Sarpy commercial assessment +{yoy_pct:.1f}% YoY "
                                f"(${prior:,.0f} -> ${assd:,.0f}) at {addr or pid}"
                            ),
                            source_url=self.layer_url,
                            dedupe_key=make_dedupe_key(self.county_fips, "assd_spike", pid, last_upd),
                        )
                    )

        return parcels, signals, health


class SarpyLegacySalesAuditConnector(ArcGISConnectorBase):
    """
    Audits Sarpy County `Cadastral/DataTables/MapServer/1` (Parcel Sale Data).
    Publicly readable, but our live audit confirmed upstream refresh stopped at
    2021-11-10; reports `degraded` (stale archive) when latest Sale_date is >365 days old.
    """

    connector_id = "sarpy_ne_sales_table"
    county_fips = "31153"
    county_name = "Sarpy County (Omaha South)"
    state_code = "NE"
    layer_url = "https://geodata.sarpy.gov/arcgis/rest/services/Cadastral/DataTables/MapServer/1"
    expected_fields = ["PIN", "Book_and_Page", "Sale_date", "Sale_Price", "local_qual"]

    def audit_freshness(self) -> Tuple[Optional[str], ConnectorHealthLog]:
        features, health = self.check_schema_and_fetch(
            where="Sale_Price >= 100000",
            out_fields="PIN,Book_and_Page,Sale_date,Sale_Price,local_qual",
            order_by="Sale_date DESC",
            limit=3,
            return_geometry=False,
        )
        if health.status != "ok" or not features:
            return None, health
        latest_iso = epoch_ms_to_iso_date(features[0].get("attributes", {}).get("Sale_date"))
        if latest_iso:
            age_days = (datetime.date.today() - datetime.date.fromisoformat(latest_iso)).days
            if age_days > 365:
                health.status = "degraded"
                health.error = f"Upstream sales table stale: latest Sale_date is {latest_iso} ({age_days} days old)"
        return latest_iso, health
