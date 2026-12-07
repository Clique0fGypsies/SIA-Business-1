"""SEC EDGAR Form ABS-EE CMBS Conduit Maturing Loan Watchlist Connector."""

from __future__ import annotations

import datetime
import re
import time
from typing import Any, Dict, List, Optional, Tuple

import requests

from ..circuit_breaker import SchemaDriftCircuitBreaker
from ..models import ConnectorHealthLog, SignalRecord, make_dedupe_key
from ..scoring import SignalInputs, compute_signal_score

SEC_USER_AGENT = "SelectIntelligenceAnalytics/0.1 (contact@selectintelligenceanalytics.com)"
EFTS_URL = "https://efts.sec.gov/LATEST/search-index"
VINTAGE_RE = re.compile(r"\b(201[4-9]|202[0-6])\b")


def estimate_months_to_maturity(trust_name: str, as_of: Optional[datetime.date] = None) -> Optional[int]:
    """
    Estimate conduit CMBS balloon maturity wall from trust vintage year.
    Standard conduit CMBS trusts (e.g., `2016-P6`, `2017-C38`, `2018-C43`) carry
    10-year fixed-rate balloon loans maturing in `vintage + 10` years; 5-year
    conduits (`2022-5C1`, `2024-5C5`) carry 5-year loans maturing in `vintage + 5`.
    """
    as_of = as_of or datetime.date.today()
    m = VINTAGE_RE.search(trust_name)
    if not m:
        return None
    vintage = int(m.group(1))
    is_five_year = bool(re.search(r"-5C\d", trust_name, flags=re.IGNORECASE))
    term_years = 5 if is_five_year else 10
    est_maturity = datetime.date(vintage + term_years, 12, 31)
    months = (est_maturity.year - as_of.year) * 12 + (est_maturity.month - as_of.month)
    return max(0, months)


class SecAbsEeCmbsConnector:
    """
    Queries SEC EDGAR Full-Text Search (`efts.sec.gov/LATEST/search-index`) for
    recent Form ABS-EE commercial mortgage-backed securities (CMBS) conduit filings
    and flags trusts entering the <=24-month maturity wall.
    """

    connector_id = "sec_edgar_absee_cmbs"
    expected_fields = ["adsh", "file_date", "form", "display_names"]

    def __init__(
        self,
        breaker: Optional[SchemaDriftCircuitBreaker] = None,
        session: Optional[requests.Session] = None,
        timeout: int = 25,
    ) -> None:
        self.breaker = breaker or SchemaDriftCircuitBreaker()
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = SEC_USER_AGENT
        self.timeout = timeout

    def fetch_maturing_cmbs_watchlist(
        self,
        lookback_days: int = 45,
        max_months_to_maturity: int = 24,
        limit: int = 25,
        as_of: Optional[datetime.date] = None,
    ) -> Tuple[List[SignalRecord], ConnectorHealthLog]:
        if not self.breaker.allow_request(self.connector_id):
            cs = self.breaker.get_state(self.connector_id)
            return [], ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=None,
                state="US",
                status="circuit_open",
                circuit_state=cs.state,
                expected_fields=list(self.expected_fields),
                error=cs.last_error,
            )

        as_of = as_of or datetime.date.today()
        start_dt = (as_of - datetime.timedelta(days=lookback_days)).isoformat()
        end_dt = as_of.isoformat()
        t0 = time.monotonic()

        try:
            resp = self.session.get(
                EFTS_URL,
                params={
                    "q": '"Commercial Mortgage" OR "CMBS"',
                    "forms": "ABS-EE",
                    "dateRange": "custom",
                    "startdt": start_dt,
                    "enddt": end_dt,
                    "from": 0,
                    "size": min(100, limit * 3),
                },
                timeout=self.timeout,
            )
            resp.raise_for_status()
            data = resp.json()
            hits = data.get("hits", {}).get("hits", [])

            if hits:
                sample_src = hits[0].get("_source", {})
                is_valid, missing = self.breaker.validate_schema(
                    self.connector_id, self.expected_fields, sample_src.keys()
                )
                if not is_valid:
                    cs = self.breaker.get_state(self.connector_id)
                    return [], ConnectorHealthLog(
                        connector_id=self.connector_id,
                        county_fips=None,
                        state="US",
                        status="schema_drift",
                        circuit_state=cs.state,
                        expected_fields=list(self.expected_fields),
                        missing_fields=missing,
                        http_status=resp.status_code,
                        latency_ms=int((time.monotonic() - t0) * 1000),
                        error=f"SEC EFTS schema drift: missing {missing}",
                    )

            signals: List[SignalRecord] = []
            seen_trusts = set()

            for h in hits:
                src = h.get("_source", {})
                names = src.get("display_names") or []
                trust_name = names[0] if names else "Unknown CMBS Trust"
                if trust_name in seen_trusts:
                    continue
                months_left = estimate_months_to_maturity(trust_name, as_of=as_of)
                if months_left is None or months_left > max_months_to_maturity:
                    continue

                seen_trusts.add(trust_name)
                adsh = src.get("adsh") or ""
                ciks = src.get("ciks") or []
                cik_num = ciks[0].lstrip("0") if ciks else ""
                adsh_nodash = adsh.replace("-", "")
                filing_url = (
                    f"https://www.sec.gov/Archives/edgar/data/{cik_num}/{adsh_nodash}/{adsh}-index.htm"
                    if cik_num and adsh_nodash
                    else "https://www.sec.gov/edgar/searchedgar/companysearch"
                )
                file_date = src.get("file_date")

                score, components = compute_signal_score(
                    SignalInputs(
                        cmbs_months_to_maturity=months_left,
                        is_commercial_asset=True,
                    )
                )
                components["trust_name"] = trust_name
                components["accession_number"] = adsh
                components["file_date"] = file_date
                components["epistemic_note"] = (
                    "Trust-level maturity estimate from Form ABS-EE conduit vintage; "
                    "loan-level Exhibit 102 XML drill-down required for specific property refi gap."
                )

                signals.append(
                    SignalRecord(
                        county_fips="00000",  # National CMBS trust-level watchlist
                        parcel_id=adsh,
                        address=trust_name,
                        signal_type="cmbs_maturity",
                        signal_score=score,
                        score_components=components,
                        trigger_summary=(
                            f"SEC Form ABS-EE CMBS Maturity Watch: {trust_name} "
                            f"(est. {months_left} mo to balloon maturity; filed {file_date})"
                        ),
                        source_url=filing_url,
                        dedupe_key=make_dedupe_key("US", "sec_absee", adsh),
                    )
                )
                if len(signals) >= limit:
                    break

            cs = self.breaker.record_success(self.connector_id)
            return signals, ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=None,
                state="US",
                status="ok",
                circuit_state=cs.state,
                rows_fetched=len(signals),
                expected_fields=list(self.expected_fields),
                http_status=resp.status_code,
                latency_ms=int((time.monotonic() - t0) * 1000),
            )
        except Exception as exc:
            cs = self.breaker.record_failure(self.connector_id, str(exc))
            return [], ConnectorHealthLog(
                connector_id=self.connector_id,
                county_fips=None,
                state="US",
                status="circuit_open" if cs.state == "open" else "degraded",
                circuit_state=cs.state,
                expected_fields=list(self.expected_fields),
                latency_ms=int((time.monotonic() - t0) * 1000),
                error=str(exc),
            )
