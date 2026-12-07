"""Douglas County, NE (Omaha, FIPS 31055) — Live SmartGov Parcels + honest gated Sales audit."""

from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional, Tuple

from ..models import ConnectorHealthLog, SignalRecord, make_dedupe_key
from ..scoring import SignalInputs, compute_signal_score
from .base import ArcGISConnectorBase, epoch_ms_to_iso_date, extract_wgs84_point


class DouglasCommercialParcelsConnector(ArcGISConnectorBase):
    """
    Polls DOGIS `vector/SmartGov_Parcels/MapServer/0` (public, unauthenticated)
    for commercial/industrial parcel updates (`CHG_DATE DESC`) and assessment-spike detection.
    """

    connector_id = "douglas_ne_parcels"
    county_fips = "31055"
    county_name = "Douglas County (Omaha)"
    state_code = "NE"
    layer_url = "https://dcgis.org/server/rest/services/vector/SmartGov_Parcels/MapServer/0"
    expected_fields = [
        "PIN",
        "OWNER_NAME",
        "PROPERTY_A",
        "CLASS",
        "DCAACCTYPE",
        "LAND_VALUE",
        "IMPROVEMEN",
        "TOTAL_VALU",
        "CHG_DATE",
    ]

    def fetch_recent_commercial_parcels(
        self,
        since_date: Optional[datetime.date] = None,
        prior_assessments: Optional[Dict[str, float]] = None,
        limit: int = 30,
    ) -> Tuple[List[Dict[str, Any]], List[SignalRecord], ConnectorHealthLog]:
        where_parts = ["CLASS IN ('C', 'I')", "TOTAL_VALU >= 500000"]
        if since_date is not None:
            where_parts.append(f"CHG_DATE >= DATE '{since_date.isoformat()}'")
        where = " AND ".join(where_parts)

        features, health = self.check_schema_and_fetch(
            where=where,
            out_fields=(
                "OBJECTID,PIN,OWNER_NAME,PROPERTY_A,PROP_CITY,CLASS,DCAACCTYPE,"
                "LAND_VALUE,IMPROVEMEN,TOTAL_VALU,BLDG_SF,BLDG_YRBLT,BLDG_DESC,ACRES,CHG_DATE"
            ),
            order_by="CHG_DATE DESC",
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
            pid = str(attrs.get("PIN") or "").strip()
            total_val = float(attrs.get("TOTAL_VALU") or 0.0)
            chg_date = epoch_ms_to_iso_date(attrs.get("CHG_DATE"))
            addr = (attrs.get("PROPERTY_A") or "").strip() or None
            owner = (attrs.get("OWNER_NAME") or "").strip() or None

            parcels.append(
                {
                    "county_fips": self.county_fips,
                    "parcel_id": pid,
                    "address": addr,
                    "city": (attrs.get("PROP_CITY") or "Omaha").strip(),
                    "owner_name": owner,
                    "property_class": attrs.get("DCAACCTYPE") or attrs.get("CLASS"),
                    "assessed_value": total_val,
                    "land_value": attrs.get("LAND_VALUE"),
                    "improvement_value": attrs.get("IMPROVEMEN"),
                    "building_sqft": attrs.get("BLDG_SF"),
                    "year_built": attrs.get("BLDG_YRBLT"),
                    "chg_date": chg_date,
                    "lat": lat,
                    "lon": lon,
                }
            )

            prior = prior_map.get(pid)
            if prior and prior > 0 and total_val > 0:
                yoy_pct = ((total_val - prior) / prior) * 100.0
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
                                f"Douglas commercial assessment +{yoy_pct:.1f}% YoY "
                                f"(${prior:,.0f} -> ${total_val:,.0f}) at {addr or pid}"
                            ),
                            source_url=self.layer_url,
                            dedupe_key=make_dedupe_key(self.county_fips, "assd_spike", pid, chg_date),
                        )
                    )

        return parcels, signals, health


def douglas_sales_gated_health() -> ConnectorHealthLog:
    """
    Honest status record for Douglas County deed/sales feed:
    - Beacon (beacon.schneidercorp.com) & LandmarkWeb require interactive portal/ToS session.
    - AGOL `Douglas_Parcel_Sales_RES` returns HTTP 499 Token Required.
    - Excluded per SIA policy (no auth/CAPTCHA/ToS bypass).
    """
    return ConnectorHealthLog(
        connector_id="douglas_ne_sales",
        county_fips="31055",
        state="NE",
        status="gated_excluded",
        circuit_state="closed",
        rows_fetched=0,
        http_status=499,
        error=(
            "No unauthenticated public sales REST feed. AGOL Douglas_Parcel_Sales_RES returns "
            "499 Token Required; Beacon/LandmarkWeb are interactive portals (excluded, no bypass)."
        ),
    )
