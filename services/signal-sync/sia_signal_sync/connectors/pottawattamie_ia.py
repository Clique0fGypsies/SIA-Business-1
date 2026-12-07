"""Pottawattamie County, IA (Council Bluffs, FIPS 19155) — Live Sales & Commercial Parcels."""

from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional, Tuple

from ..models import ConnectorHealthLog, DailySaleRecord, make_dedupe_key
from .base import ArcGISConnectorBase, epoch_ms_to_iso_date, extract_wgs84_point


class PottawattamieSalesConnector(ArcGISConnectorBase):
    """
    Polls Pottawattamie County `PublicDataEnterprise/PublicData_Assessor_Sale/FeatureServer/0`.
    Live unauthenticated feed with SLSDATE, SLSAMT, CLASSCODE, NUTCODE, RECORDING, ADDRESS.
    NOTE: Our live schema audit confirmed this public layer currently publishes `RESIDENTIAL`
    class sales only (commercial/industrial sales are not exposed in this public layer).
    We ingest verified public transfers honestly tagged with their exact `CLASSCODE`.
    """

    connector_id = "pottawattamie_ia_sales"
    county_fips = "19155"
    county_name = "Pottawattamie County (Council Bluffs)"
    state_code = "IA"
    layer_url = (
        "https://gis.pottcounty-ia.gov/arcgis/rest/services/"
        "PublicDataEnterprise/PublicData_Assessor_Sale/FeatureServer/0"
    )
    expected_fields = [
        "GISNUM",
        "CLASSCODE",
        "NUTCODE",
        "SLSAMT",
        "RECORDING",
        "ADDRESS",
        "SLSDATE",
        "SaleID",
    ]

    def fetch_recent_sales(
        self,
        since_date: Optional[datetime.date] = None,
        min_price: float = 100_000.0,
        limit: int = 25,
    ) -> Tuple[List[DailySaleRecord], ConnectorHealthLog]:
        where_parts = [f"SLSAMT >= {float(min_price):.0f}"]
        if since_date is not None:
            where_parts.append(f"SLSDATE >= DATE '{since_date.isoformat()}'")
        where = " AND ".join(where_parts)

        features, health = self.check_schema_and_fetch(
            where=where,
            out_fields="OBJECTID,GISNUM,CLASSCODE,NUTCODE,SLSAMT,RATIO,RECORDING,SLSTYP,ADDRESS,VALIDATIONNO,SLSDATE,SaleID",
            order_by="SLSDATE DESC",
            limit=limit,
            return_geometry=True,
        )
        if health.status != "ok":
            return [], health

        sales: List[DailySaleRecord] = []
        for feat in features:
            attrs = feat.get("attributes") or {}
            lat, lon = extract_wgs84_point(feat.get("geometry"))
            sale_date = epoch_ms_to_iso_date(attrs.get("SLSDATE"))
            pid = str(attrs.get("GISNUM") or "").strip() or None
            rec_id = str(attrs.get("SaleID") or attrs.get("RECORDING") or attrs.get("OBJECTID") or "")
            price = float(attrs["SLSAMT"]) if attrs.get("SLSAMT") is not None else None
            prop_class = (attrs.get("CLASSCODE") or "").strip() or None
            nut = str(attrs.get("NUTCODE") or "").strip()
            is_arms_length = True if nut.startswith("0") else (False if nut else None)
            addr = (attrs.get("ADDRESS") or "").strip() or None

            dedupe_key = make_dedupe_key(self.county_fips, self.connector_id, pid, rec_id, sale_date)
            sales.append(
                DailySaleRecord(
                    county_fips=self.county_fips,
                    state_code=self.state_code,
                    source_system=self.connector_id,
                    source_record_id=rec_id,
                    dedupe_key=dedupe_key,
                    parcel_id=pid,
                    situs_address=addr,
                    city="Council Bluffs",
                    sale_date=sale_date,
                    recorded_date=None,  # Public layer exposes RECORDING doc # but not separate recorded date
                    sale_price=price,
                    property_class=prop_class,
                    asset_class="Residential (Public Layer Scope)" if prop_class == "RESIDENTIAL" else prop_class,
                    lat=lat,
                    lon=lon,
                    county_recording_lag_days=None,
                    source_url=self.layer_url,
                    raw=attrs,
                    epistemic_tag="VERIFIED",
                    is_arms_length=is_arms_length,
                )
            )
        return sales, health


class PottawattamieCommercialParcelsConnector(ArcGISConnectorBase):
    """Polls Pottawattamie `PublicData_Parcels/FeatureServer/0` for commercial parcel inventory."""

    connector_id = "pottawattamie_ia_parcels"
    county_fips = "19155"
    county_name = "Pottawattamie County (Council Bluffs)"
    state_code = "IA"
    layer_url = (
        "https://gis.pottcounty-ia.gov/arcgis/rest/services/"
        "PublicDataEnterprise/PublicData_Parcels/FeatureServer/0"
    )
    expected_fields = ["PIN", "OWNER", "ADDRESS", "PROPCLASS", "TOTALVALUE", "LANDVALUE", "BLDGVALUE"]

    def fetch_commercial_parcels(self, limit: int = 20) -> Tuple[List[Dict[str, Any]], ConnectorHealthLog]:
        features, health = self.check_schema_and_fetch(
            where="UPPER(PROPCLASS) LIKE '%COMM%' AND TOTALVALUE >= 500000",
            out_fields="OBJECTID,PIN,OWNER,ADDRESS,PROPCLASS,LANDVALUE,BLDGVALUE,TOTALVALUE,DEED",
            order_by="TOTALVALUE DESC",
            limit=limit,
            return_geometry=True,
        )
        if health.status != "ok":
            return [], health
        rows = []
        for feat in features:
            attrs = feat.get("attributes") or {}
            lat, lon = extract_wgs84_point(feat.get("geometry"))
            rows.append(
                {
                    "county_fips": self.county_fips,
                    "parcel_id": attrs.get("PIN"),
                    "address": attrs.get("ADDRESS"),
                    "owner_name": attrs.get("OWNER"),
                    "property_class": attrs.get("PROPCLASS"),
                    "assessed_value": attrs.get("TOTALVALUE"),
                    "deed_ref": attrs.get("DEED"),
                    "lat": lat,
                    "lon": lon,
                }
            )
        return rows, health
