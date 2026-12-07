"""Data models aligned 1:1 with packages/db/migrations/001_sia_core_schema.sql."""

from __future__ import annotations

import datetime
import hashlib
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional


def make_dedupe_key(*parts: Any) -> str:
    """Deterministic SHA-256 hex digest for at-least-once safe upserts."""
    normalized = "|".join("" if p is None else str(p).strip().upper() for p in parts)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]


def to_wkt_point(lon: Optional[float], lat: Optional[float]) -> Optional[str]:
    """Return PostGIS EWKT point string or None if coordinates are missing/invalid."""
    if lon is None or lat is None:
        return None
    if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
        return None
    return f"SRID=4326;POINT({lon:.6f} {lat:.6f})"


@dataclass
class DailySaleRecord:
    """Matches `sia_daily_sales` table columns in 001_sia_core_schema.sql."""

    county_fips: str
    state_code: str
    source_system: str
    source_record_id: str
    dedupe_key: str
    parcel_id: Optional[str] = None
    situs_address: Optional[str] = None
    city: Optional[str] = None
    buyer_name: Optional[str] = None
    seller_name: Optional[str] = None
    sale_date: Optional[str] = None  # YYYY-MM-DD
    recorded_date: Optional[str] = None  # YYYY-MM-DD
    sale_price: Optional[float] = None
    property_class: Optional[str] = None
    asset_class: Optional[str] = None
    building_sqft: Optional[float] = None
    year_built: Optional[int] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    county_recording_lag_days: Optional[int] = None
    last_synced_at: str = field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
    )
    source_url: Optional[str] = None
    raw: Dict[str, Any] = field(default_factory=dict)
    epistemic_tag: str = "VERIFIED"
    is_arms_length: Optional[bool] = None

    def to_db_row(self) -> Dict[str, Any]:
        """Serialize to exact `sia_daily_sales` upsert payload."""
        return {
            "county_fips": self.county_fips,
            "state_code": self.state_code,
            "source_system": self.source_system,
            "source_record_id": self.source_record_id,
            "dedupe_key": self.dedupe_key,
            "parcel_id": self.parcel_id,
            "situs_address": self.situs_address,
            "city": self.city,
            "buyer_name": self.buyer_name,
            "seller_name": self.seller_name,
            "sale_date": self.sale_date,
            "recorded_date": self.recorded_date,
            "sale_price": self.sale_price,
            "property_class": self.property_class,
            "asset_class": self.asset_class,
            "building_sqft": self.building_sqft,
            "year_built": self.year_built,
            "geom": to_wkt_point(self.lon, self.lat),
            "county_recording_lag_days": self.county_recording_lag_days,
            "last_synced_at": self.last_synced_at,
            "source_url": self.source_url,
            "raw": self.raw,
            "epistemic_tag": self.epistemic_tag,
            "is_arms_length": self.is_arms_length,
        }


@dataclass
class SignalRecord:
    """Matches `sia_signals` table columns in 001_sia_core_schema.sql."""

    county_fips: str
    signal_type: str  # permit|assessment_spike|cmbs_maturity|tax_delinquency|sale_flip|other
    signal_score: int  # 0..100
    score_components: Dict[str, Any]
    trigger_summary: str
    dedupe_key: str
    parcel_id: Optional[str] = None
    address: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    source_url: Optional[str] = None
    detected_at: str = field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
    )
    embargo_until: Optional[str] = None  # NULL lets DB trigger compute via sia_compute_embargo

    def to_db_row(self) -> Dict[str, Any]:
        return {
            "county_fips": self.county_fips,
            "parcel_id": self.parcel_id,
            "address": self.address,
            "geom": to_wkt_point(self.lon, self.lat),
            "signal_type": self.signal_type,
            "signal_score": max(0, min(100, int(self.signal_score))),
            "score_components": self.score_components,
            "trigger_summary": self.trigger_summary,
            "source_url": self.source_url,
            "detected_at": self.detected_at,
            "embargo_until": self.embargo_until,
            "dedupe_key": self.dedupe_key,
        }


@dataclass
class CompRecord:
    """Matches `sia_comps` table columns in 001_sia_core_schema.sql."""

    address: str
    county_fips: str
    state_code: str
    sale_price: float
    sale_date: Optional[str] = None
    city: Optional[str] = None
    parcel_id: Optional[str] = None
    asset_class: Optional[str] = None
    building_sqft: Optional[float] = None
    cap_rate: Optional[float] = None
    noi: Optional[float] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    visibility: str = "public_benchmark"
    f21_epistemic_tag: str = "VERIFIED"
    source_daily_sale_dedupe_key: Optional[str] = None
    notes: Optional[str] = None

    def to_db_row(self) -> Dict[str, Any]:
        return {
            "org_id": None,
            "visibility": self.visibility,
            "f21_epistemic_tag": self.f21_epistemic_tag,
            "address": self.address,
            "city": self.city,
            "state_code": self.state_code,
            "county_fips": self.county_fips,
            "parcel_id": self.parcel_id,
            "geom": to_wkt_point(self.lon, self.lat),
            "sale_price": self.sale_price,
            "cap_rate": self.cap_rate,
            "noi": self.noi,
            "asset_class": self.asset_class,
            "building_sqft": self.building_sqft,
            "sale_date": self.sale_date,
            "notes": self.notes,
        }


@dataclass
class ConnectorHealthLog:
    """Matches `connector_health_logs` table columns in 001_sia_core_schema.sql."""

    connector_id: str
    county_fips: Optional[str]
    state: Optional[str]
    status: str  # ok|degraded|schema_drift|circuit_open|gated_excluded
    circuit_state: str  # closed|open|half_open
    rows_fetched: int = 0
    expected_fields: List[str] = field(default_factory=list)
    missing_fields: List[str] = field(default_factory=list)
    http_status: Optional[int] = None
    latency_ms: Optional[int] = None
    error: Optional[str] = None
    checked_at: str = field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
    )

    def to_db_row(self) -> Dict[str, Any]:
        return asdict(self)
