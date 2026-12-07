"""Mocked unit tests for county ArcGIS & SEC EDGAR ABS-EE connectors."""

import datetime
from typing import Any, Dict

from sia_signal_sync.connectors.lancaster_ne import LancasterSalesConnector
from sia_signal_sync.connectors.minnehaha_sd import SiouxFallsCommercialPermitsConnector
from sia_signal_sync.connectors.polk_ia import PolkCountyAssessorAuditConnector
from sia_signal_sync.connectors.sarpy_ne import SarpyCommercialParcelsConnector
from sia_signal_sync.connectors.sec_absee import SecAbsEeCmbsConnector, estimate_months_to_maturity


class _FakeResp:
    def __init__(self, status_code: int, payload: Dict[str, Any]):
        self.status_code = status_code
        self._payload = payload

    def json(self) -> Dict[str, Any]:
        return self._payload

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class _FakeSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.headers = {}

    def get(self, url, params=None, timeout=None):
        return self.responses.pop(0)


def test_lancaster_sales_parses_lag_and_ratio_signal():
    meta = {
        "fields": [{"name": f} for f in LancasterSalesConnector.expected_fields]
    }
    query = {
        "features": [
            {
                "attributes": {
                    "OBJECTID": 1,
                    "PID": "1234567890",
                    "InstNum": "2026099999",
                    "SalePrice": 1_200_000.0,
                    "SaleDate": 1790640000000,      # 2026-09-29
                    "RecordedDate": 1790726400000,  # 2026-09-30 (1 day lag)
                    "PropType": "Com",
                    "SiteAddress": "501 W A ST, LINCOLN, NE 68522",
                    "Grantor": "OLD OWNER LLC",
                    "Grantee": "NEW BUYER LLC",
                    "AssdValue": 600_000,           # 2.0x ratio -> reassessment shock signal
                    "SaleValidityCode": "01",
                },
                "geometry": {"x": -96.727, "y": 40.798},
            }
        ]
    }
    sess = _FakeSession([_FakeResp(200, meta), _FakeResp(200, query)])
    conn = LancasterSalesConnector(session=sess)
    sales, signals, health = conn.fetch_commercial_sales(limit=5)

    assert health.status == "ok"
    assert len(sales) == 1
    assert sales[0].county_recording_lag_days == 1
    assert sales[0].is_arms_length is True
    assert sales[0].to_db_row()["geom"] == "SRID=4326;POINT(-96.727000 40.798000)"
    assert len(signals) == 1
    assert signals[0].signal_type == "assessment_spike"


def test_sioux_falls_permits_deduplicates_trade_subpermits():
    meta = {"fields": [{"name": f} for f in SiouxFallsCommercialPermitsConnector.expected_fields]}
    query = {
        "features": [
            {
                "attributes": {
                    "PERMITNUMBER": "Permit-CB-1",
                    "MAINADDRESS": "5005 W Equestrian Pl, Sioux Falls, SD",
                    "PERMITTYPE": "Commercial Building",
                    "WORKCLASS": "Plumbing",
                    "PERMITSTATUS": "Issued",
                    "ISSUEDATE": 1796169600000,
                    "VALUATION": 400_000.0,
                },
                "geometry": {"x": -96.78, "y": 43.54},
            },
            {
                "attributes": {
                    "PERMITNUMBER": "Permit-CB-2",
                    "MAINADDRESS": "5005 W Equestrian Pl, Sioux Falls, SD",
                    "PERMITTYPE": "Commercial Building",
                    "WORKCLASS": "Electrical",
                    "PERMITSTATUS": "Issued",
                    "ISSUEDATE": 1796169600000,
                    "VALUATION": 400_000.0,
                },
                "geometry": {"x": -96.78, "y": 43.54},
            },
        ]
    }
    sess = _FakeSession([_FakeResp(200, meta), _FakeResp(200, query)])
    conn = SiouxFallsCommercialPermitsConnector(session=sess)
    sigs, health = conn.fetch_commercial_permits()
    assert health.status == "ok"
    assert len(sigs) == 1
    assert sigs[0].signal_type == "permit"
    assert sigs[0].signal_score == 12


def test_sarpy_assessment_spike_detection():
    meta = {"fields": [{"name": f} for f in SarpyCommercialParcelsConnector.expected_fields]}
    query = {
        "features": [
            {
                "attributes": {
                    "PARCELID": "011137061",
                    "OWNERNME1": "WILSHIRE PROPERTIES LLC",
                    "SITEADDRESS": "1620 WILSHIRE DR",
                    "CLASSCD": "C",
                    "CLASSDSCRP": "COMMERCIAL",
                    "CNTASSDVAL": 2_600_000.0,
                    "LNDVALUE": 500_000.0,
                    "IMPVALUE": 2_100_000.0,
                    "LASTUPDATE": 1796342400000,
                },
                "geometry": {"rings": [[[-95.92, 41.15], [-95.91, 41.15], [-95.91, 41.16]]]},
            }
        ]
    }
    sess = _FakeSession([_FakeResp(200, meta), _FakeResp(200, query)])
    conn = SarpyCommercialParcelsConnector(session=sess)
    parcels, sigs, health = conn.fetch_recent_commercial_parcels(
        prior_assessments={"011137061": 2_000_000.0}  # +30% YoY
    )
    assert health.status == "ok"
    assert len(parcels) == 1
    assert len(sigs) == 1
    assert sigs[0].signal_score == 20


def test_polk_403_waf_marked_gated_excluded():
    sess = _FakeSession([_FakeResp(403, {})])
    health = PolkCountyAssessorAuditConnector(session=sess).audit_access()
    assert health.status == "gated_excluded"
    assert health.http_status == 403


def test_sec_absee_maturity_estimate_and_connector():
    as_of = datetime.date(2026, 12, 6)
    assert estimate_months_to_maturity("CITIGROUP COMMERCIAL MORTGAGE TRUST 2016-P6", as_of) == 0
    assert estimate_months_to_maturity("Wells Fargo Commercial Mortgage Trust 2017-C38", as_of) == 12
    assert estimate_months_to_maturity("Wells Fargo Commercial Mortgage Trust 2025-5C5", as_of) == 48

    efts_resp = {
        "hits": {
            "hits": [
                {
                    "_source": {
                        "adsh": "0001888524-26-021667",
                        "file_date": "2026-12-01",
                        "form": "ABS-EE",
                        "ciks": ["0001707817"],
                        "display_names": ["Wells Fargo Commercial Mortgage Trust 2017-C38  (CIK 0001707817)"],
                    }
                }
            ]
        }
    }
    sess = _FakeSession([_FakeResp(200, efts_resp)])
    sigs, health = SecAbsEeCmbsConnector(session=sess).fetch_maturing_cmbs_watchlist(as_of=as_of)
    assert health.status == "ok"
    assert len(sigs) == 1
    assert sigs[0].signal_type == "cmbs_maturity"
    assert sigs[0].signal_score == 25
