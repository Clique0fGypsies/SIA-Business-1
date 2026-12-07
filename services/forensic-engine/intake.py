"""
Stage 01 Intake & Strict Citation Schema for SIA — Forensic Screener.

Enforces the strict LLM-vs-Python boundary:
- Any upstream LLM extraction (e.g., Gemini structured JSON) MUST emit data conforming
  to `DealIntake` with explicit `[File, p. X]` citations and `F21` epistemic status tags.
- Deterministic Python modules (`f21_audit.py`, `valuation_dscr.py`, `excel_generator.py`)
  perform 100% of financial calculations.
"""

from __future__ import annotations

import csv
import io
import re
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field, field_validator


CITATION_PATTERN = re.compile(r"^\[.+?,\s*(p\.|pp\.|Tab|Sheet|§|Row|Assessor|FEMA|Shelf).+\]$", re.IGNORECASE)


class EpistemicStatus(str, Enum):
    VERIFIED = "VERIFIED"
    PRO_FORMA = "PRO_FORMA"
    DD_GATE = "DD_GATE"
    SIA_CORPUS_LEAD = "SIA_CORPUS_LEAD"


class CitedValue(BaseModel):
    """A single extracted numeric or text fact anchored to a primary document citation."""

    value: float
    citation: str = Field(
        ...,
        description="Exact source citation, e.g. '[OM.pdf, p. 14]' or '[T12_PL.xlsx, Tab P&L, Row 22]'",
    )
    status: EpistemicStatus = EpistemicStatus.VERIFIED
    note: str = ""

    @field_validator("citation")
    @classmethod
    def check_citation_brackets(cls, v: str) -> str:
        s = v.strip()
        if not (s.startswith("[") and s.endswith("]")):
            raise ValueError(f"Citation must be wrapped in brackets like '[OM.pdf, p. 12]', got: {v!r}")
        return s


class UnitRow(BaseModel):
    """Unit-level rent roll line item."""

    unit_id: str
    unit_type: str
    sf: float = 0.0
    occupied: bool = True
    in_place_monthly_rent: float = 0.0
    market_monthly_rent: float = 0.0
    delinquent_balance: float = 0.0
    lease_end: str = ""
    citation: str = "[RentRoll.csv, Row 1]"


class PropertyProfile(BaseModel):
    deal_name: str
    address: str
    city: str
    state: str = Field(..., min_length=2, max_length=2)
    county: str
    asset_class: str = "multifamily"
    units: int = Field(..., ge=1)
    gross_sf: float = Field(..., gt=0)
    year_built: int = 1985
    asking_price: CitedValue
    fema_flood_zone: str = "X"
    parcel_count: int = 1
    broker_name: str = "Listing Broker"
    broker_firm: str = "Brokerage Firm"


class FinancialSnapshot(BaseModel):
    """Extracted historical, T12, and broker pro forma figures (all cited)."""

    # Revenue
    gross_potential_rent: CitedValue
    vacancy_and_concessions: CitedValue
    other_income: CitedValue = Field(
        default_factory=lambda: CitedValue(value=0.0, citation="[OM.pdf, p. 1]", status=EpistemicStatus.VERIFIED)
    )
    broker_pro_forma_egi: CitedValue
    broker_pro_forma_noi: CitedValue
    historical_prior_year_noi: Optional[CitedValue] = None

    # Expenses (T12 as reported by seller/broker)
    reported_property_tax: CitedValue
    reported_insurance: CitedValue
    reported_management_fee: CitedValue
    reported_repairs_maintenance: CitedValue
    reported_utilities: CitedValue
    reported_payroll_admin: CitedValue
    reported_capex_reserve: CitedValue

    # Documentation quality indicators for deterministic F21 scoring
    has_monthly_t12_pl: bool = False
    has_prior_2yr_tax_returns_or_audited_fs: bool = False
    has_unit_level_rent_roll: bool = True
    rent_roll_is_stale_carried_forward: bool = False
    has_public_tax_bill_verified: bool = False
    has_public_fema_verified: bool = True
    internal_om_contradictions_count: int = 0
    unverified_pro_forma_rent_jump_pct: float = 0.0


class DealIntake(BaseModel):
    """Complete Stage 01 intake package handed from extractor to deterministic engine."""

    property_profile: PropertyProfile
    financials: FinancialSnapshot
    rent_roll: list[UnitRow] = Field(default_factory=list)
    source_files: list[str] = Field(default_factory=list)
    is_sample_data: bool = False


def parse_csv_rent_roll(csv_text: str, source_file: str = "RentRoll.csv") -> list[UnitRow]:
    """Deterministically parse a messy AppFolio/Yardi/CSV rent roll into UnitRow records."""
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    rows: list[UnitRow] = []
    for idx, raw in enumerate(reader, start=2):
        norm = {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items()}

        def _num(keys: list[str], default: float = 0.0) -> float:
            for k in keys:
                if k in norm and norm[k] != "":
                    cleaned = re.sub(r"[^0-9.\-]", "", norm[k])
                    if cleaned:
                        return float(cleaned)
            return default

        unit_id = norm.get("unit") or norm.get("unit_id") or norm.get("apt") or f"U-{idx - 1}"
        unit_type = norm.get("type") or norm.get("unit_type") or norm.get("bd/ba") or "2BR/1BA"
        status_str = (norm.get("status") or norm.get("occupied") or "occupied").lower()
        occupied = status_str not in ("vacant", "false", "0", "no", "down")
        rows.append(
            UnitRow(
                unit_id=unit_id,
                unit_type=unit_type,
                sf=_num(["sf", "sqft", "sq_ft"], 750.0),
                occupied=occupied,
                in_place_monthly_rent=_num(["rent", "in_place_rent", "actual_rent", "monthly_rent"], 0.0),
                market_monthly_rent=_num(["market_rent", "pro_forma_rent", "asking_rent"], 0.0),
                delinquent_balance=_num(["delinquent", "past_due", "balance"], 0.0),
                lease_end=norm.get("lease_end") or norm.get("lease_to") or "",
                citation=f"[{source_file}, Row {idx}]",
            )
        )
    return rows


def validate_intake_citations(intake: DealIntake) -> list[str]:
    """Return a list of citation hygiene warnings (empty list means all citations valid)."""
    issues: list[str] = []
    fin = intake.financials
    cited_fields = [
        ("asking_price", intake.property_profile.asking_price),
        ("gross_potential_rent", fin.gross_potential_rent),
        ("vacancy_and_concessions", fin.vacancy_and_concessions),
        ("other_income", fin.other_income),
        ("broker_pro_forma_egi", fin.broker_pro_forma_egi),
        ("broker_pro_forma_noi", fin.broker_pro_forma_noi),
        ("reported_property_tax", fin.reported_property_tax),
        ("reported_insurance", fin.reported_insurance),
        ("reported_management_fee", fin.reported_management_fee),
        ("reported_repairs_maintenance", fin.reported_repairs_maintenance),
        ("reported_utilities", fin.reported_utilities),
        ("reported_payroll_admin", fin.reported_payroll_admin),
        ("reported_capex_reserve", fin.reported_capex_reserve),
    ]
    if fin.historical_prior_year_noi is not None:
        cited_fields.append(("historical_prior_year_noi", fin.historical_prior_year_noi))

    for name, cv in cited_fields:
        if not CITATION_PATTERN.match(cv.citation):
            issues.append(f"{name}: citation '{cv.citation}' does not include a page/tab/row locator")
    return issues


def build_sample_deal_intake() -> DealIntake:
    """
    Build a realistic, anonymized Midwest 36-unit workforce multifamily sample deal
    mirroring common OM forensic traps (omitted property tax reassessment, $0 management fee,
    $0 CapEx reserve, FEMA Zone AE insurance under-accrual, and inflated broker Pro Forma).
    """
    units: list[UnitRow] = []
    for i in range(1, 37):
        occ = i <= 34  # 34/36 = 94.4% physical occupancy
        in_place = 835.0 if occ else 0.0
        delinq = 1670.0 if i in (12, 27) else 0.0
        units.append(
            UnitRow(
                unit_id=f"Apt {100 + i}",
                unit_type="2BR/1BA",
                sf=740.0,
                occupied=occ,
                in_place_monthly_rent=in_place,
                market_monthly_rent=975.0,
                delinquent_balance=delinq,
                lease_end="2027-05-31" if i % 2 == 0 else "2027-08-31",
                citation=f"[Sample_RentRoll.xlsx, Tab RentRoll, Row {i + 1}]",
            )
        )

    return DealIntake(
        property_profile=PropertyProfile(
            deal_name="Midtown Terrace Apartments (SAMPLE)",
            address="1420 S 32nd Ave",
            city="Omaha",
            state="NE",
            county="Douglas",
            asset_class="multifamily",
            units=36,
            gross_sf=26640.0,
            year_built=1978,
            asking_price=CitedValue(
                value=3150000.0,
                citation="[Sample_OM.pdf, p. 3]",
                status=EpistemicStatus.PRO_FORMA,
                note="Broker marketed at 7.42% Pro Forma Cap ($87,500/unit)",
            ),
            fema_flood_zone="AE",
            parcel_count=1,
            broker_name="Jordan Vance",
            broker_firm="Midwest Commercial Advisors (Sample)",
        ),
        financials=FinancialSnapshot(
            gross_potential_rent=CitedValue(
                value=360720.0,
                citation="[Sample_OM.pdf, p. 14]",
                status=EpistemicStatus.VERIFIED,
                note="36 units x $835/mo annualized",
            ),
            vacancy_and_concessions=CitedValue(
                value=20040.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 6]",
                status=EpistemicStatus.VERIFIED,
                note="5.56% physical vacancy",
            ),
            other_income=CitedValue(
                value=10800.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 8]",
                status=EpistemicStatus.VERIFIED,
                note="Laundry & pet fees",
            ),
            broker_pro_forma_egi=CitedValue(
                value=412500.0,
                citation="[Sample_OM.pdf, p. 16]",
                status=EpistemicStatus.PRO_FORMA,
                note="Assumes 100% turnover to $975/mo market rent in Year 1",
            ),
            broker_pro_forma_noi=CitedValue(
                value=233800.0,
                citation="[Sample_OM.pdf, p. 16]",
                status=EpistemicStatus.PRO_FORMA,
                note="Omits tax reassessment, third-party mgmt fee, flood surcharge, and CapEx reserve",
            ),
            historical_prior_year_noi=CitedValue(
                value=171500.0,
                citation="[Sample_TaxReturn_2025.pdf, p. 2]",
                status=EpistemicStatus.VERIFIED,
                note="Prior full-year Schedule E net before debt service",
            ),
            reported_property_tax=CitedValue(
                value=28400.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 14]",
                status=EpistemicStatus.VERIFIED,
                note="Prior assessed basis $1.26M; will reassess toward purchase price",
            ),
            reported_insurance=CitedValue(
                value=19200.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 15]",
                status=EpistemicStatus.VERIFIED,
                note="$533/unit — excludes FEMA Zone AE flood endorsement",
            ),
            reported_management_fee=CitedValue(
                value=0.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 16]",
                status=EpistemicStatus.DD_GATE,
                note="Self-managed by seller; $0 recorded on T12",
            ),
            reported_repairs_maintenance=CitedValue(
                value=34200.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 17]",
                status=EpistemicStatus.VERIFIED,
            ),
            reported_utilities=CitedValue(
                value=29800.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 18]",
                status=EpistemicStatus.VERIFIED,
            ),
            reported_payroll_admin=CitedValue(
                value=14500.0,
                citation="[Sample_T12.xlsx, Tab P&L, Row 19]",
                status=EpistemicStatus.VERIFIED,
            ),
            reported_capex_reserve=CitedValue(
                value=0.0,
                citation="[Sample_OM.pdf, p. 16]",
                status=EpistemicStatus.DD_GATE,
                note="$0 replacement reserve modeled by broker",
            ),
            has_monthly_t12_pl=True,
            has_prior_2yr_tax_returns_or_audited_fs=False,
            has_unit_level_rent_roll=True,
            rent_roll_is_stale_carried_forward=False,
            has_public_tax_bill_verified=False,
            has_public_fema_verified=True,
            internal_om_contradictions_count=2,
            unverified_pro_forma_rent_jump_pct=16.8,
        ),
        rent_roll=units,
        source_files=["Sample_OM.pdf", "Sample_T12.xlsx", "Sample_RentRoll.xlsx"],
        is_sample_data=True,
    )
