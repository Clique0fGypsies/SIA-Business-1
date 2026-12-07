"""Macro & Flood enrichment integrating SIA's fetch_cre_public_data.py (Treasury, NY Fed SOFR, FEMA NFHL, Census FIPS)."""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_FETCHER_PATH = Path(
    r"C:\Users\luchs\.gemini\config\skills\sia-investment-analysis\scripts\fetch_cre_public_data.py"
)


def _load_public_data_module(script_path: Path = DEFAULT_FETCHER_PATH):
    """Dynamically load SIA's canonical fetch_cre_public_data.py if present on disk."""
    if not script_path.exists():
        return None
    spec = importlib.util.spec_from_file_location("sia_fetch_cre_public_data", str(script_path))
    if spec is None or spec.loader is None:
        return None
    mod = importlib.util.module_from_spec(spec)
    sys.modules.setdefault("sia_fetch_cre_public_data", mod)
    spec.loader.exec_module(mod)
    return mod


def fetch_live_macro_snapshot() -> Dict[str, Any]:
    """
    Pull live U.S. Treasury Daily Par Yield Curve (2Y/5Y/7Y/10Y/30Y) and
    NY Fed Reference Rates (SOFR/EFFR/OBFR) via fetch_cre_public_data.py.
    """
    mod = _load_public_data_module()
    if mod is None:
        return {
            "status": "UNVERIFIED",
            "error": f"fetch_cre_public_data.py not found at {DEFAULT_FETCHER_PATH}",
            "rates": [],
        }
    rates: List[Dict[str, Any]] = mod.fetch_macro_rates()
    verified = [r for r in rates if r.get("status") == "VERIFIED"]
    by_id = {r["series_id"]: r for r in verified}
    return {
        "status": "VERIFIED" if verified else "UNVERIFIED",
        "source": "U.S. Treasury Daily Yield Curve & NY Fed Reference Rates",
        "ust_10y_pct": by_id.get("UST10Y", {}).get("value"),
        "ust_5y_pct": by_id.get("UST5Y", {}).get("value"),
        "sofr_pct": by_id.get("SOFR", {}).get("value"),
        "effr_pct": by_id.get("EFFR", {}).get("value"),
        "rates": rates,
    }


def enrich_point_fema_and_census(
    lat: Optional[float],
    lon: Optional[float],
    address: Optional[str] = None,
    include_census: bool = False,
) -> Dict[str, Any]:
    """
    Enrich a property coordinate/address with FEMA NFHL Flood Zone and optional Census FIPS/Tract.
    """
    mod = _load_public_data_module()
    if mod is None:
        return {
            "fema_nfhl": {"status": "UNVERIFIED", "error": "fetch_cre_public_data.py unavailable"},
            "census_geo": {"status": "UNVERIFIED", "error": "fetch_cre_public_data.py unavailable"},
        }

    geo: Dict[str, Any] = {"status": "SKIPPED"}
    if (lat is None or lon is None) and address:
        geo = mod.geocode_address(address)
        if geo.get("status") == "VERIFIED":
            lat = geo.get("lat")
            lon = geo.get("lon")
    elif include_census and lat is not None and lon is not None:
        geo = mod.geocode_coordinates(lat, lon)

    if lat is not None and lon is not None:
        fema = mod.fetch_fema_flood_zone(lat, lon)
    else:
        fema = {"status": "UNVERIFIED", "error": "No coordinates available"}

    return {
        "fema_nfhl": fema,
        "in_sfha": fema.get("status") == "VERIFIED" and fema.get("sfha_tf") == "T",
        "census_geo": geo,
    }
