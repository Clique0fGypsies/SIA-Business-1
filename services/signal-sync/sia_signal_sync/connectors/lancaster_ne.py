"""Lancaster County, NE (Lincoln, FIPS 31109) — Live public Property Sales ArcGIS REST connector."""

from __future__ import annotations

import datetime
from typing import List, Optional, Tuple

from ..models import ConnectorHealthLog, DailySaleRecord, SignalRecord, make_dedupe_key
from ..scoring import SignalInputs, compute_signal_score
from .base import ArcGISConnectorBase, compute_lag_days, epoch_ms_to_iso_date, extract_wgs84_point


class LancasterSalesConnector(ArcGISConnectorBase):
    """
    Polls Lancaster County Assessor `PropertySales/MapServer/0` (last 12 months).
    Unauthenticated public ArcGIS REST endpoint with SaleDate, RecordedDate,
    SalePrice, Grantor, Grantee, PropType, AssdValue, and WGS84 point geometry.
    """

    connector_id = "lancaster_ne_sales"
    county_fips = "31109"
    county_name = "Lancaster County (Lincoln)"
    state_code = "NE"
    layer_url = "https://gis.lincoln.ne.gov/public/rest/services/Assessor/PropertySales/MapServer/0"
    expected_fields = [
        "PID",
        "InstNum",
        "SalePrice",
        "SaleDate",
        "RecordedDate",
        "PropType",
        "SiteAddress",
        "Grantor",
        "Grantee",
        "AssdValue",
    ]

    def fetch_commercial_sales(
        self,
        since_date: Optional[datetime.date] = None,
        min_price: float = 100_000.0,
        limit: int = 50,
    ) -> Tuple[List[DailySaleRecord], List[SignalRecord], ConnectorHealthLog]:
        where_parts = ["PropType = 'Com'", f"SalePrice >= {float(min_price):.0f}"]
        if since_date is not None:
            where_parts.append(f"RecordedDate >= DATE '{since_date.isoformat()}'")
        where = " AND ".join(where_parts)

        features, health = self.check_schema_and_fetch(
            where=where,
            out_fields=(
                "OBJECTID,PID,InstNum,InstType,SalePrice,SaleDate,RecordedDate,"
                "SaleType,SaleValidityCode,PropType,SiteAddress,Grantor,Grantee,"
                "SalePriceSF,AssdValue,SaleRatioTotalValue,ResYrBlt,ResFlrArea"
            ),
            order_by="RecordedDate DESC",
            limit=limit,
            return_geometry=True,
        )
        if health.status != "ok":
            return [], [], health

        sales: List[DailySaleRecord] = []
        signals: List[SignalRecord] = []
        for feat in features:
            attrs = feat.get("attributes") or {}
            geom = feat.get("geometry")
            lat, lon = extract_wgs84_point(geom)
            sale_date = epoch_ms_to_iso_date(attrs.get("SaleDate"))
            recorded_date = epoch_ms_to_iso_date(attrs.get("RecordedDate"))
            lag_days = compute_lag_days(sale_date, recorded_date)
            pid = str(attrs.get("PID") or "").strip() or None
            inst = str(attrs.get("InstNum") or attrs.get("OBJECTID") or "").strip()
            price = float(attrs["SalePrice"]) if attrs.get("SalePrice") is not None else None
            assd = float(attrs["AssdValue"]) if attrs.get("AssdValue") else None
            validity = str(attrs.get("SaleValidityCode") or "").strip()
            is_arms_length = True if validity == "01" else (False if validity else None)
            addr = (attrs.get("SiteAddress") or "").strip() or None
            yr_built = int(attrs["ResYrBlt"]) if attrs.get("ResYrBlt") and attrs["ResYrBlt"] > 1800 else None
            sqft = float(attrs["ResFlrArea"]) if attrs.get("ResFlrArea") and attrs["ResFlrArea"] > 0 else None

            dedupe_key = make_dedupe_key(self.county_fips, self.connector_id, pid, inst, sale_date)
            rec = DailySaleRecord(
                county_fips=self.county_fips,
                state_code=self.state_code,
                source_system=self.connector_id,
                source_record_id=inst,
                dedupe_key=dedupe_key,
                parcel_id=pid,
                situs_address=addr,
                city="Lincoln",
                buyer_name=(attrs.get("Grantee") or "").strip() or None,
                seller_name=(attrs.get("Grantor") or "").strip() or None,
                sale_date=sale_date,
                recorded_date=recorded_date,
                sale_price=price,
                property_class=attrs.get("PropType"),
                asset_class="Commercial",
                building_sqft=sqft,
                year_built=yr_built,
                lat=lat,
                lon=lon,
                county_recording_lag_days=lag_days,
                source_url=self.layer_url,
                raw=attrs,
                epistemic_tag="VERIFIED",
                is_arms_length=is_arms_length,
            )
            sales.append(rec)

            # Flag sale-to-assessed anomalies (<0.75 discount or >1.50 reassessment shock)
            if price and assd and assd > 0:
                ratio = price / assd
                if ratio < 0.75 or ratio > 1.50:
                    score, components = compute_signal_score(
                        SignalInputs(
                            sale_to_assessed_ratio=ratio,
                            is_commercial_asset=True,
                        )
                    )
                    summary = (
                        f"Commercial sale ${price:,.0f} vs assessed ${assd:,.0f} "
                        f"({ratio:.2f}x ratio) at {addr or pid}"
                    )
                    signals.append(
                        SignalRecord(
                            county_fips=self.county_fips,
                            parcel_id=pid,
                            address=addr,
                            lat=lat,
                            lon=lon,
                            signal_type="sale_flip" if ratio < 0.75 else "assessment_spike",
                            signal_score=score,
                            score_components=components,
                            trigger_summary=summary,
                            source_url=self.layer_url,
                            dedupe_key=make_dedupe_key(self.county_fips, "sale_ratio", pid, inst),
                        )
                    )

        return sales, signals, health
