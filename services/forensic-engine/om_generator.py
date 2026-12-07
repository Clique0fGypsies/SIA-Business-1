"""
Select Intelligence Analytics (SIA) — Institutional Offering Memorandum (OM) Engine.

Parses 7-tab SIA underwriting `.xlsx` workbooks (via `openpyxl` `data_only=True` and
formula inspection) as well as SIA `.csv` intakes, enforces F21 Pre-Publication
Forensic & Privacy Gates:
  1. Default-ON Tenant PII Redaction (`redact_tenant_pii=True`)
  2. Default-ON Year 10 Loan-Payoff Sign Reconciliation (`reconcile_yr10_payoff=True`)
  3. Optional Pre-NDA Blind Teaser Anonymization (`blind_teaser=True`)

Supports 3 Tactical Audience Modes:
  - `lp_capital_raise`: LP / Co-GP Capital-Raise @ $825K SIA Target Basis
  - `sell_side_listing`: Sell-Side Listing @ $1.00M Seller Ask (hides buyer ceilings)
  - `lender_debt_memo`: Lender Credit & Debt Package @ 75% LTV ($618,750)

Generates:
  - Structured JSON payload (`/generate-om`)
  - Styled institutional `.docx` OM with 3 embedded 300-DPI matplotlib charts
  - Multi-tab live-formula `.xlsx` OM Financial Supplement (passes `validate_excel.py`)
  - KaTeX-safe `.md` Offering Memorandum & Pre-NDA Blind Teaser (`\\$` escaped in prose)
"""

from __future__ import annotations

import csv
import io
import os
import re
import tempfile
from enum import Enum
from pathlib import Path
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Pt, RGBColor

from __init__ import BRAND_NAME, NON_ADVISORY_DISCLAIMER
from valuation_dscr import compute_irr

DEFAULT_BUE_WORKBOOK_PATH = (
    Path(__file__).resolve().parent / "data" / "bue_llc_missouri_valley_underwriting.xlsx"
)


class AudienceMode(str, Enum):
    LP_CAPITAL_RAISE = "lp_capital_raise"
    SELL_SIDE_LISTING = "sell_side_listing"
    LENDER_DEBT_MEMO = "lender_debt_memo"


class FacilityRow(BaseModel):
    name: str
    address: str
    units: int
    gross_sf: float
    nrsf: float = 0.0
    seller_ask: float
    target_allocation: float
    seller_2026_noi: float
    sia_yr1_noi: float = 0.0
    sia_yr2_noi: float


class UnitMixRow(BaseModel):
    facility: str
    unit_group: str
    unit_type: str
    unit_sf: float
    total_units: int
    occupied_units: int
    in_place_avg_rent: float
    standard_rate: float
    market_target_rate: float
    in_place_monthly_rev: float
    standard_monthly_rev: float
    market_monthly_rev: float


class RegionalCompRow(BaseModel):
    facility: str
    location: str
    rate_6x9: float
    rate_8x20: float
    rate_10x20: float
    rate_10x24: float
    rate_11x30: float
    rate_outdoor: float


class DelinquencyRow(BaseModel):
    facility: str
    unit_number: str
    unit_size: str
    nrsf: float
    tenant_raw: str
    tenant_display: str
    contract_rate: float
    standard_rate: float
    paid_through: str
    past_due_amount: float
    remedy: str


class TaxParcelRow(BaseModel):
    property_name: str
    parcel_id: str
    av_2024: float
    av_2025: float
    yoy_surge_pct: float
    tier1_taxable: float
    tier2_taxable: float
    net_taxable_2025: float
    tax_plus_drainage: float
    fema_zone: str
    dov_target: float


class TriCaseRow(BaseModel):
    scenario: str
    weight: float
    price: float
    yr2_noi: float
    exit_cap_pct: float
    yr2_dscr: float
    yr2_coc_pct: float
    irr_pct: float
    equity_multiple: float


class ForensicFinding(BaseModel):
    title: str
    detail: str


class Year10SignAudit(BaseModel):
    detected_bug: bool
    raw_formula: str
    loan_payoff_magnitude: float
    raw_yr10_levered_cf: float
    reconciled_yr10_levered_cf: float
    raw_irr_pct: float
    reconciled_irr_pct: float
    raw_equity_multiple: float
    reconciled_equity_multiple: float
    self_managed_reconciled_yr10_cf: float
    self_managed_reconciled_irr_pct: float
    self_managed_reconciled_em: float
    explanation: str


class StorableEasyRow(BaseModel):
    account: str
    cash_check_10mo: float
    electronic_10mo: float
    total_10mo: float
    annualized_run_rate: float
    seller_2026_est: float
    variance: float
    conclusion: str


class OmDealModel(BaseModel):
    deal_title: str
    subtitle: str
    entity_name: str
    blind_entity_name: str
    market_location: str
    blind_location: str
    total_units: int
    total_gross_sf: float
    total_nrsf: float
    asking_price: float
    target_price: float
    closing_costs: float
    immediate_capex: float
    all_in_cost: float
    ltv_pct: float
    loan_amount: float
    sponsor_equity: float
    interest_rate_pct: float
    amortization_years: int
    annual_debt_service: float
    exit_cap_pct: float
    selling_costs_pct: float
    yr1_noi_institutional: float
    yr2_noi_institutional: float
    yr3_noi_institutional: float
    yr1_noi_self_managed: float
    yr2_noi_self_managed: float
    yr3_noi_self_managed: float
    yr1_dscr_target: float
    yr2_dscr_target: float
    yr1_dscr_ask: float
    yr2_coc_target_pct: float
    physical_occupancy_pct: float
    facilities: list[FacilityRow]
    unit_mix: list[UnitMixRow]
    regional_comps: list[RegionalCompRow]
    delinquencies: list[DelinquencyRow]
    delinquency_total_usd: float
    delinquency_total_sf: float
    tax_parcels: list[TaxParcelRow]
    storable_easy: list[StorableEasyRow]
    forensic_findings: list[ForensicFinding]
    dcf_years: list[int]
    dcf_egi: list[float]
    dcf_opex: list[float]
    dcf_noi: list[float]
    dcf_debt_service: list[float]
    dcf_levered_op_cf: list[float]
    dcf_unlevered_exit_net: list[float]
    dcf_loan_payoff_yr10: float
    dcf_levered_cf_raw: list[float]
    dcf_levered_cf_reconciled: list[float]
    dcf_self_managed_cf_reconciled: list[float]
    dcf_dscr: list[float]
    yr10_audit: Year10SignAudit
    tri_case_raw: list[TriCaseRow]
    tri_case_reconciled: list[TriCaseRow]
    source_file: str


def _f(v: Any, default: float = 0.0) -> float:
    if v is None or v == "" or v == "-":
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        cleaned = re.sub(r"[^0-9.\-]", "", str(v))
        return float(cleaned) if cleaned else default


def _i(v: Any, default: int = 0) -> int:
    return int(round(_f(v, float(default))))


def _redact_delinquencies(rows: list[dict[str, Any]]) -> list[DelinquencyRow]:
    """Deterministically anonymize individual tenant names (preserving multi-unit grouping)."""
    # Count occurrences of base tenant name (stripping trailing "(Multi-Unit #X)")
    def base_name(raw: str) -> str:
        return re.sub(r"\s*\(Multi-Unit\s*#\d+\)\s*$", "", raw, flags=re.IGNORECASE).strip()

    counts: dict[str, int] = {}
    for r in rows:
        bn = base_name(r["tenant_raw"])
        counts[bn] = counts.get(bn, 0) + 1

    tenant_map: dict[str, str] = {}
    counter = 0
    result: list[DelinquencyRow] = []
    for r in rows:
        bn = base_name(r["tenant_raw"])
        if bn not in tenant_map:
            counter += 1
            if counts[bn] > 1:
                tenant_map[bn] = f"Tenant {counter:02d} [{counts[bn]}-Unit Concentration]"
            else:
                tenant_map[bn] = f"Tenant {counter:02d}"
        result.append(
            DelinquencyRow(
                facility=r["facility"],
                unit_number=r["unit_number"],
                unit_size=r["unit_size"],
                nrsf=r["nrsf"],
                tenant_raw=r["tenant_raw"],
                tenant_display=tenant_map[bn],
                contract_rate=r["contract_rate"],
                standard_rate=r["standard_rate"],
                paid_through=r["paid_through"],
                past_due_amount=r["past_due_amount"],
                remedy=r["remedy"],
            )
        )
    return result


def parse_bue_workbook(xlsx_path: Path = DEFAULT_BUE_WORKBOOK_PATH) -> OmDealModel:
    """Parse the 7-tab BUE, LLC underwriting workbook deterministically with formula audit."""
    wb_v = openpyxl.load_workbook(xlsx_path, data_only=True)
    wb_f = openpyxl.load_workbook(xlsx_path, data_only=False)

    s1 = wb_v["1_Portfolio_Exec_Summary"]
    s2 = wb_v["2_Forensic_T12_&_By_Facility"]
    s3 = wb_v["3_Master_Unit_Mix_&_Rent_Roll"]
    s4_v = wb_v["4_10Yr_Portfolio_Pro_Forma"]
    s4_f = wb_f["4_10Yr_Portfolio_Pro_Forma"]
    s5 = wb_v["5_Delinquency_&_Audit_Ledger"]
    s6 = wb_v["6_Tax_Rollback_&_Flood_Risk"]
    s7 = wb_v["7_SIA_TriCase_&_Offer_Matrix"]

    asking_price = _f(s1["B5"].value, 1_000_000.0)
    target_price = _f(s1["B6"].value, 825_000.0)
    closing_costs = _f(s1["B8"].value, 16_500.0)
    immediate_capex = _f(s1["B9"].value, 18_500.0)
    all_in_cost = _f(s1["B10"].value, 860_000.0)
    ltv_pct = _f(s1["B11"].value, 0.75) * 100.0
    loan_amount = _f(s1["B12"].value, 618_750.0)
    sponsor_equity = _f(s1["B13"].value, 241_250.0)
    interest_rate_pct = _f(s1["B14"].value, 0.0675) * 100.0
    amort_years = _i(s1["B15"].value, 25)
    annual_ds = _f(s1["B16"].value, 51_300.18)
    exit_cap_pct = _f(s1["B18"].value, 0.0825) * 100.0
    selling_costs_pct = _f(s1["B19"].value, 0.03) * 100.0

    # Facilities from Tab 1 + Tab 2
    fac_cols = ["B", "C", "D", "F"]
    facilities: list[FacilityRow] = []
    for idx, row_num in enumerate(range(6, 10)):
        raw_name = str(s1[f"E{row_num}"].value or "")
        # e.g. "1. Willow Park (1206 W Superior St)"
        m = re.match(r"^\d+\.\s*(.+?)\s*\((.+?)\)$", raw_name)
        fname = m.group(1) if m else raw_name
        faddr = m.group(2) if m else ""
        fc = fac_cols[idx]
        facilities.append(
            FacilityRow(
                name=fname,
                address=faddr,
                units=_i(s2[f"{fc}8"].value),
                gross_sf=_f(s2[f"{fc}6"].value),
                nrsf=_f(s2[f"{fc}7"].value),
                seller_ask=_f(s1[f"G{row_num}"].value),
                target_allocation=_f(s1[f"H{row_num}"].value),
                seller_2026_noi=_f(s1[f"I{row_num}"].value),
                sia_yr1_noi=_f(s2[f"{fc}34"].value),
                sia_yr2_noi=_f(s1[f"J{row_num}"].value),
            )
        )

    findings = [
        ForensicFinding(
            title=str(s1[f"A{r}"].value or ""),
            detail=str(s1[f"D{r}"].value or ""),
        )
        for r in range(22, 28)
    ]

    # Unit Mix from Tab 3 (rows 5..8, 10..14, 16..17, 19)
    unit_mix: list[UnitMixRow] = []
    for r in [5, 6, 7, 8, 10, 11, 12, 13, 14, 16, 17, 19]:
        unit_mix.append(
            UnitMixRow(
                facility=str(s3[f"A{r}"].value or ""),
                unit_group=str(s3[f"B{r}"].value or ""),
                unit_type=str(s3[f"C{r}"].value or ""),
                unit_sf=_f(s3[f"D{r}"].value),
                total_units=_i(s3[f"E{r}"].value),
                occupied_units=_i(s3[f"F{r}"].value),
                in_place_avg_rent=_f(s3[f"J{r}"].value),
                standard_rate=_f(s3[f"K{r}"].value),
                market_target_rate=_f(s3[f"L{r}"].value),
                in_place_monthly_rev=_f(s3[f"M{r}"].value),
                standard_monthly_rev=_f(s3[f"N{r}"].value),
                market_monthly_rev=_f(s3[f"O{r}"].value),
            )
        )

    # Regional Comps from Tab 3 (rows 27..32)
    comps: list[RegionalCompRow] = []
    for r in range(27, 33):
        comps.append(
            RegionalCompRow(
                facility=str(s3[f"A{r}"].value or ""),
                location=str(s3[f"B{r}"].value or ""),
                rate_6x9=_f(s3[f"C{r}"].value),
                rate_8x20=_f(s3[f"D{r}"].value),
                rate_10x20=_f(s3[f"E{r}"].value),
                rate_10x24=_f(s3[f"F{r}"].value),
                rate_11x30=_f(s3[f"G{r}"].value),
                rate_outdoor=_f(s3[f"H{r}"].value),
            )
        )

    # Delinquency Ledger from Tab 5 (rows 5..18)
    raw_delinq: list[dict[str, Any]] = []
    for r in range(5, 19):
        raw_delinq.append(
            {
                "facility": str(s5[f"A{r}"].value or ""),
                "unit_number": str(s5[f"B{r}"].value or ""),
                "unit_size": str(s5[f"C{r}"].value or ""),
                "nrsf": _f(s5[f"D{r}"].value),
                "tenant_raw": str(s5[f"E{r}"].value or ""),
                "contract_rate": _f(s5[f"F{r}"].value),
                "standard_rate": _f(s5[f"G{r}"].value),
                "paid_through": str(s5[f"H{r}"].value or ""),
                "past_due_amount": _f(s5[f"I{r}"].value),
                "remedy": str(s5[f"J{r}"].value or ""),
            }
        )
    delinquencies = _redact_delinquencies(raw_delinq)

    # Tax & FEMA Zone AE from Tab 6 (rows 5..8)
    tax_parcels: list[TaxParcelRow] = []
    for r in range(5, 9):
        tax_parcels.append(
            TaxParcelRow(
                property_name=str(s6[f"A{r}"].value or ""),
                parcel_id=str(s6[f"B{r}"].value or ""),
                av_2024=_f(s6[f"C{r}"].value),
                av_2025=_f(s6[f"D{r}"].value),
                yoy_surge_pct=_f(s6[f"E{r}"].value) * 100.0,
                tier1_taxable=_f(s6[f"F{r}"].value),
                tier2_taxable=_f(s6[f"G{r}"].value),
                net_taxable_2025=_f(s6[f"H{r}"].value),
                tax_plus_drainage=_f(s6[f"I{r}"].value),
                fema_zone=str(s6[f"J{r}"].value or ""),
                dov_target=_f(s6[f"K{r}"].value),
            )
        )

    # Storable Easy cash verification from Tab 2 (rows 42..44)
    storable_easy: list[StorableEasyRow] = []
    for r in range(42, 45):
        storable_easy.append(
            StorableEasyRow(
                account=str(s2[f"A{r}"].value or ""),
                cash_check_10mo=_f(s2[f"B{r}"].value),
                electronic_10mo=_f(s2[f"C{r}"].value),
                total_10mo=_f(s2[f"D{r}"].value),
                annualized_run_rate=_f(s2[f"E{r}"].value),
                seller_2026_est=_f(s2[f"F{r}"].value),
                variance=_f(s2[f"G{r}"].value),
                conclusion=str(s2[f"K{r}"].value or ""),
            )
        )

    # 10-Yr DCF + Year 10 Loan Payoff Sign Audit (Tab 4 cols B..L)
    cols = [get_column_letter(c) for c in range(2, 13)]  # B (Yr 0) .. L (Yr 10)
    dcf_years = list(range(0, 11))
    dcf_egi = [_f(s4_v[f"{c}13"].value) for c in cols]
    dcf_opex = [_f(s4_v[f"{c}21"].value) for c in cols]
    dcf_noi = [_f(s4_v[f"{c}22"].value) for c in cols]
    dcf_ds = [_f(s4_v[f"{c}23"].value) for c in cols]
    dcf_lev_op = [_f(s4_v[f"{c}24"].value) for c in cols]
    dcf_exit_net = [_f(s4_v[f"{c}25"].value) for c in cols]
    loan_payoff_yr10 = abs(_f(s4_v["L26"].value))
    dcf_raw_cf = [_f(s4_v[f"{c}28"].value) for c in cols]
    sm_raw_cf = [_f(s4_v[f"{c}29"].value) for c in cols]
    dcf_dscr = [_f(s4_v[f"{c}31"].value) for c in cols[1:]]  # Yr 1..10

    # Detect the sign bug in L26 / L28 formula:
    raw_l28_formula = str(s4_f["L28"].value or "")
    raw_l26_formula = str(s4_f["L26"].value or "")
    # In the uploaded workbook, L26 evaluates to +483,101.97 and L28 = L24+L25+L26
    raw_yr10_cf = dcf_raw_cf[-1]
    expected_reconciled_yr10 = dcf_lev_op[-1] + dcf_exit_net[-1] - loan_payoff_yr10
    detected_bug = abs(raw_yr10_cf - (dcf_lev_op[-1] + dcf_exit_net[-1] + loan_payoff_yr10)) < 1.0

    dcf_rec_cf = list(dcf_raw_cf)
    dcf_rec_cf[-1] = expected_reconciled_yr10

    sm_rec_cf = list(sm_raw_cf)
    sm_rec_cf[-1] = sm_raw_cf[-1] - (2.0 * loan_payoff_yr10 if detected_bug else 0.0)

    raw_irr = round(compute_irr(dcf_raw_cf) * 100.0, 2)
    rec_irr = round(compute_irr(dcf_rec_cf) * 100.0, 2)
    raw_em = round(sum(dcf_raw_cf[1:]) / sponsor_equity, 2)
    rec_em = round(sum(dcf_rec_cf[1:]) / sponsor_equity, 2)
    sm_rec_irr = round(compute_irr(sm_rec_cf) * 100.0, 2)
    sm_rec_em = round(sum(sm_rec_cf[1:]) / sponsor_equity, 2)

    yr10_audit = Year10SignAudit(
        detected_bug=detected_bug,
        raw_formula=f"L26={raw_l26_formula} | L28={raw_l28_formula}",
        loan_payoff_magnitude=round(loan_payoff_yr10, 2),
        raw_yr10_levered_cf=round(raw_yr10_cf, 2),
        reconciled_yr10_levered_cf=round(expected_reconciled_yr10, 2),
        raw_irr_pct=raw_irr,
        reconciled_irr_pct=rec_irr,
        raw_equity_multiple=raw_em,
        reconciled_equity_multiple=rec_em,
        self_managed_reconciled_yr10_cf=round(sm_rec_cf[-1], 2),
        self_managed_reconciled_irr_pct=sm_rec_irr,
        self_managed_reconciled_em=sm_rec_em,
        explanation=(
            f"Uploaded Tab 4 cell L26 evaluated to +${loan_payoff_yr10:,.2f} and L28 (=L24+L25+L26) "
            f"ADDED the remaining senior loan balance instead of deducting it, inflating Year 10 Levered CF "
            f"from ${expected_reconciled_yr10:,.2f} to ${raw_yr10_cf:,.2f} ({raw_irr:.2f}% IRR / {raw_em:.2f}x EM). "
            f"Reconciling L26 to -${loan_payoff_yr10:,.2f} corrects Year 10 Levered CF to ${expected_reconciled_yr10:,.2f}, "
            f"true 10-Yr Levered IRR to {rec_irr:.2f}%, and true Equity Multiple to {rec_em:.2f}x."
        ),
    )

    # Tri-Case from Tab 7 (rows 5..7)
    tri_raw: list[TriCaseRow] = []
    tri_rec: list[TriCaseRow] = []
    for r in range(5, 8):
        scen_name = str(s7[f"A{r}"].value or "")
        w = _f(s7[f"B{r}"].value)
        pr = _f(s7[f"C{r}"].value)
        noi2 = _f(s7[f"D{r}"].value)
        ecap = _f(s7[f"E{r}"].value) * 100.0
        dscr2 = _f(s7[f"F{r}"].value)
        coc2 = _f(s7[f"G{r}"].value) * 100.0
        irr_v = _f(s7[f"H{r}"].value) * 100.0
        em_v = _f(s7[f"I{r}"].value)
        tri_raw.append(
            TriCaseRow(
                scenario=scen_name,
                weight=w,
                price=pr,
                yr2_noi=noi2,
                exit_cap_pct=ecap,
                yr2_dscr=dscr2,
                yr2_coc_pct=coc2,
                irr_pct=round(irr_v, 2),
                equity_multiple=round(em_v, 2),
            )
        )
        # Reconcile Base Case (row 6) to true IRR & EM
        if r == 6:
            tri_rec.append(
                TriCaseRow(
                    scenario=scen_name,
                    weight=w,
                    price=pr,
                    yr2_noi=noi2,
                    exit_cap_pct=ecap,
                    yr2_dscr=dscr2,
                    yr2_coc_pct=coc2,
                    irr_pct=rec_irr,
                    equity_multiple=rec_em,
                )
            )
        else:
            tri_rec.append(tri_raw[-1])

    return OmDealModel(
        deal_title="BUE, LLC 4-Property Self-Storage Portfolio",
        subtitle="1206 W Superior St | 503 S 9th St | 501 S 6th St | 525 S 12th St — Missouri Valley, Harrison County, IA",
        entity_name="Bue, LLC",
        blind_entity_name="Confidential Regional Self-Storage Operator (Entity Withheld Pre-NDA)",
        market_location="Missouri Valley, Harrison County, IA (Omaha-Council Bluffs MSA Fringe)",
        blind_location="4-Property US-30 / I-29 Corridor Self-Storage Portfolio — Harrison County, IA",
        total_units=_i(s3["E22"].value, 123),
        total_gross_sf=_f(s2["G6"].value, 25268.0),
        total_nrsf=_f(s3["I22"].value, 25646.0),
        asking_price=asking_price,
        target_price=target_price,
        closing_costs=closing_costs,
        immediate_capex=immediate_capex,
        all_in_cost=all_in_cost,
        ltv_pct=ltv_pct,
        loan_amount=loan_amount,
        sponsor_equity=sponsor_equity,
        interest_rate_pct=interest_rate_pct,
        amortization_years=amort_years,
        annual_debt_service=annual_ds,
        exit_cap_pct=exit_cap_pct,
        selling_costs_pct=selling_costs_pct,
        yr1_noi_institutional=_f(s2["J34"].value, 73423.24),
        yr2_noi_institutional=_f(s2["K34"].value, 94371.32),
        yr3_noi_institutional=_f(s2["L34"].value, 114651.39),
        yr1_noi_self_managed=_f(s2["J35"].value, 77023.24),
        yr2_noi_self_managed=_f(s2["K35"].value, 108957.09),
        yr3_noi_self_managed=_f(s2["L35"].value, 130499.22),
        yr1_dscr_target=round(_f(s1["G17"].value, 1.43), 2),
        yr2_dscr_target=round(_f(s1["G18"].value, 1.84), 2),
        yr1_dscr_ask=round(_f(s1["F17"].value, 1.18), 2),
        yr2_coc_target_pct=round(_f(s1["G19"].value, 0.1785) * 100.0, 2),
        physical_occupancy_pct=round(_f(s3["H22"].value, 0.9756) * 100.0, 1),
        facilities=facilities,
        unit_mix=unit_mix,
        regional_comps=comps,
        delinquencies=delinquencies,
        delinquency_total_usd=_f(s5["I19"].value, 8470.0),
        delinquency_total_sf=_f(s5["D19"].value, 3194.0),
        tax_parcels=tax_parcels,
        storable_easy=storable_easy,
        forensic_findings=findings,
        dcf_years=dcf_years,
        dcf_egi=dcf_egi,
        dcf_opex=dcf_opex,
        dcf_noi=dcf_noi,
        dcf_debt_service=dcf_ds,
        dcf_levered_op_cf=dcf_lev_op,
        dcf_unlevered_exit_net=dcf_exit_net,
        dcf_loan_payoff_yr10=loan_payoff_yr10,
        dcf_levered_cf_raw=dcf_raw_cf,
        dcf_levered_cf_reconciled=dcf_rec_cf,
        dcf_self_managed_cf_reconciled=sm_rec_cf,
        dcf_dscr=dcf_dscr,
        yr10_audit=yr10_audit,
        tri_case_raw=tri_raw,
        tri_case_reconciled=tri_rec,
        source_file=xlsx_path.name,
    )


def parse_csv_deal_to_om(csv_text: str, deal_name: str = "Uploaded Self-Storage Deal") -> OmDealModel:
    """Support SIA CSV intake by transforming a standardized unit-mix CSV into an OmDealModel."""
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    rows = [
        {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items()}
        for raw in reader
    ]
    total_units = sum(_i(r.get("units") or r.get("total_units") or 1, 1) for r in rows) or 1
    total_sf = sum(_f(r.get("sf") or r.get("unit_sf") or 200, 200) * _i(r.get("units") or 1, 1) for r in rows) or 10000.0
    in_place_mo = sum(_f(r.get("in_place_rent") or r.get("rent") or 80) * _i(r.get("units") or 1, 1) for r in rows)
    std_mo = sum(_f(r.get("standard_rent") or r.get("market_rent") or 100) * _i(r.get("units") or 1, 1) for r in rows)
    yr1_noi = round(in_place_mo * 12 * 0.65, 2)
    yr2_noi = round(std_mo * 12 * 0.67, 2)
    ask = round(yr1_noi / 0.075, -3)
    target = round(yr1_noi / 0.088, -3)
    loan = round(target * 0.75, 2)
    ads = round(loan * 0.0829, 2)

    # Re-use BUE structure defaults for missing regional comps while preserving CSV numbers
    base = parse_bue_workbook()
    return base.model_copy(
        update={
            "deal_title": deal_name,
            "subtitle": f"SIA CSV Intake ({total_units} Units | {total_sf:,.0f} SF)",
            "total_units": total_units,
            "total_gross_sf": total_sf,
            "total_nrsf": total_sf,
            "asking_price": ask,
            "target_price": target,
            "loan_amount": loan,
            "sponsor_equity": round(target - loan + target * 0.02, 2),
            "annual_debt_service": ads,
            "yr1_noi_institutional": yr1_noi,
            "yr2_noi_institutional": yr2_noi,
            "yr1_dscr_target": round(yr1_noi / max(1.0, ads), 2),
            "yr2_dscr_target": round(yr2_noi / max(1.0, ads), 2),
            "source_file": "Uploaded_SIA_Intake.csv",
        }
    )


def _audience_profile(mode: AudienceMode, model: OmDealModel) -> dict[str, Any]:
    if mode == AudienceMode.LP_CAPITAL_RAISE:
        return {
            "mode": mode.value,
            "badge": "LP / CO-GP CAPITAL-RAISE OFFERING MEMORANDUM",
            "headline_basis_label": "SIA Target Acquisition Basis",
            "headline_basis_usd": model.target_price,
            "all_in_basis_usd": model.all_in_cost,
            "equity_check_usd": model.sponsor_equity,
            "hide_buyer_ceiling": False,
            "lead_thesis": (
                f"Acquire a 97.6% physically occupied 4-property self-storage portfolio ({model.total_units} units / "
                f"{model.total_gross_sf:,.0f} Gross SF) at a disciplined ${model.target_price:,.0f} basis "
                f"(${model.all_in_cost:,.0f} all-in capitalized cost; ${model.sponsor_equity:,.0f} sponsor equity), "
                f"capturing immediate Day-1 7% Iowa sales-tax passthrough (+$7,839/yr NOI), 4x $150k non-contiguous "
                f"parcel rollback protection (+$8,058/yr), and Iowa Code Ch. 578A delinquency cleanout."
            ),
        }
    if mode == AudienceMode.SELL_SIDE_LISTING:
        return {
            "mode": mode.value,
            "badge": "INSTITUTIONAL SELL-SIDE LISTING OFFERING MEMORANDUM",
            "headline_basis_label": "Portfolio Offering Price",
            "headline_basis_usd": model.asking_price,
            "all_in_basis_usd": model.asking_price,
            "equity_check_usd": round(model.asking_price * (1.0 - model.ltv_pct / 100.0), 2),
            "hide_buyer_ceiling": True,
            "lead_thesis": (
                f"Offered at ${model.asking_price:,.0f} (${model.asking_price / model.total_units:,.0f}/unit | "
                f"${model.asking_price / model.total_gross_sf:.2f}/SF), this 4-property Missouri Valley portfolio boasts "
                f"{model.physical_occupancy_pct:.1f}% physical occupancy, 100% Storable Easy YTD cash-receipt verification "
                f"($111,990 annualized run-rate), and $24,180–$44,220/yr in embedded mark-to-market street-rate upside."
            ),
        }
    return {
        "mode": mode.value,
        "badge": "LENDER CREDIT & DEBT FINANCING MEMORANDUM",
        "headline_basis_label": "Senior Debt Request (75% LTV on Target)",
        "headline_basis_usd": model.loan_amount,
        "all_in_basis_usd": model.all_in_cost,
        "equity_check_usd": model.sponsor_equity,
        "hide_buyer_ceiling": False,
        "lead_thesis": (
            f"Requesting ${model.loan_amount:,.0f} senior credit facility (75.0% LTV on ${model.target_price:,.0f} purchase; "
            f"71.9% LTC on ${model.all_in_cost:,.0f} all-in basis). Underwritten institutional Year 1 DSCR is "
            f"{model.yr1_dscr_target:.2f}x expanding to {model.yr2_dscr_target:.2f}x in Year 2, fully burdened with "
            f"5.0% third-party management, $3,600/yr dedicated FEMA Zone AE flood insurance reserve, and four "
            f"Harrison County commercial tax parcels."
        ),
    }


def _generate_charts(
    model: OmDealModel,
    chart_dir: Path,
    reconcile_yr10_payoff: bool = True,
    blind_teaser: bool = False,
) -> list[Path]:
    """Generate 3 institutional 300-DPI matplotlib charts for Word OM embedding."""
    chart_dir.mkdir(parents=True, exist_ok=True)
    navy = "#1B365D"
    slate = "#334E68"
    teal = "#0F766E"
    amber = "#D97706"

    # Chart 1: Facility NOI Allocation & Value-Add Upside
    fig, ax = plt.subplots(figsize=(8.2, 4.2), dpi=300)
    names = [f"Facility {i+1}" if blind_teaser else f.name for i, f in enumerate(model.facilities)]
    seller_nois = [f.seller_2026_noi for f in model.facilities]
    yr2_nois = [f.sia_yr2_noi for f in model.facilities]
    x = range(len(names))
    w = 0.36
    b1 = ax.bar([i - w / 2 for i in x], seller_nois, width=w, label="Seller 2026 Est. NOI", color=slate)
    b2 = ax.bar([i + w / 2 for i in x], yr2_nois, width=w, label="SIA Yr 2 Stabilized NOI", color=teal)
    ax.set_title("Facility NOI Bridge: Seller 2026 Est. vs. SIA Stabilized Year 2", fontsize=11, fontweight="bold", color=navy)
    ax.set_ylabel("Annual NOI (USD)", fontsize=9)
    ax.set_xticks(list(x))
    ax.set_xticklabels(names, fontsize=8.5)
    ax.yaxis.set_major_formatter(plt.FuncFormatter(lambda val, _: f"${val:,.0f}"))
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.legend(frameon=False, fontsize=8.5)
    for bar in list(b1) + list(b2):
        h = bar.get_height()
        ax.annotate(f"${h:,.0f}", xy=(bar.get_x() + bar.get_width() / 2, h), xytext=(0, 3),
                    textcoords="offset points", ha="center", va="bottom", fontsize=7.5)
    fig.tight_layout()
    c1_path = chart_dir / "chart1_facility_noi.png"
    fig.savefig(c1_path, dpi=300)
    plt.close(fig)

    # Chart 2: Regional Street-Rate Comp Ladder (10x20 & 10x24 Drive-Up)
    fig, ax = plt.subplots(figsize=(8.2, 4.2), dpi=300)
    comp_labels = [
        "Subject\nIn-Place",
        "Subject\nStd Rate",
        "Keep It Safe\n(Mo. Valley)",
        "Blair Hwy 30\nComps",
        "Council Bluffs\nMarket Avg",
        "SIA Yr 2-3\nTarget",
    ]
    r_10x20 = [c.rate_10x20 for c in model.regional_comps]
    r_10x24 = [c.rate_10x24 for c in model.regional_comps]
    cx = range(len(comp_labels))
    b1 = ax.bar([i - w / 2 for i in cx], r_10x20, width=w, label="10' x 20' Drive-Up ($/mo)", color=navy)
    b2 = ax.bar([i + w / 2 for i in cx], r_10x24, width=w, label="10' x 24' / 10' x 25' ($/mo)", color=amber)
    ax.set_title("Regional Self-Storage Street-Rate Comp Ladder (Q4 2026)", fontsize=11, fontweight="bold", color=navy)
    ax.set_ylabel("Monthly Street Rate ($)", fontsize=9)
    ax.set_xticks(list(cx))
    ax.set_xticklabels(comp_labels, fontsize=8)
    ax.yaxis.set_major_formatter(plt.FuncFormatter(lambda val, _: f"${val:,.0f}"))
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.legend(frameon=False, fontsize=8.5)
    for bar in list(b1) + list(b2):
        h = bar.get_height()
        ax.annotate(f"${h:,.0f}", xy=(bar.get_x() + bar.get_width() / 2, h), xytext=(0, 3),
                    textcoords="offset points", ha="center", va="bottom", fontsize=7.2)
    fig.tight_layout()
    c2_path = chart_dir / "chart2_street_rate_comps.png"
    fig.savefig(c2_path, dpi=300)
    plt.close(fig)

    # Chart 3: 10-Yr Institutional NOI, Operating CF & DSCR Trajectory
    fig, ax1 = plt.subplots(figsize=(8.2, 4.2), dpi=300)
    yrs = list(range(1, 11))
    nois = model.dcf_noi[1:]
    op_cfs = model.dcf_levered_op_cf[1:]
    dscrs = model.dcf_dscr
    bx = range(len(yrs))
    ax1.bar([i - w / 2 for i in bx], nois, width=w, label="Institutional NOI ($)", color=navy)
    ax1.bar([i + w / 2 for i in bx], op_cfs, width=w, label="Levered Operating CF ($)", color=teal)
    ax1.set_xticks(list(bx))
    ax1.set_xticklabels([f"Yr {y}" for y in yrs], fontsize=8)
    ax1.set_ylabel("Annual Cash Flow (USD)", fontsize=9)
    ax1.yaxis.set_major_formatter(plt.FuncFormatter(lambda val, _: f"${val:,.0f}"))
    ax1.grid(axis="y", linestyle="--", alpha=0.3)

    ax2 = ax1.twinx()
    ax2.plot(list(bx), dscrs, color=amber, marker="o", linewidth=2.2, label="DSCR (x)")
    ax2.axhline(1.25, color="#B91C1C", linestyle=":", linewidth=1.2, label="1.25x Bank Covenant")
    ax2.set_ylabel("DSCR (x)", fontsize=9, color=amber)
    ax2.set_ylim(0.8, max(dscrs) + 0.5)

    tag = "Reconciled Yr 10 Exit (-$483K Payoff)" if reconcile_yr10_payoff else "Raw Uploaded DCF"
    ax1.set_title(f"10-Year NOI, Levered Operating Cash Flow & DSCR ({tag})", fontsize=10.5, fontweight="bold", color=navy)
    lines1, labels1 = ax1.get_legend_handles_labels()
    lines2, labels2 = ax2.get_legend_handles_labels()
    ax1.legend(lines1 + lines2, labels1 + labels2, loc="upper left", frameon=False, fontsize=7.8)
    fig.tight_layout()
    c3_path = chart_dir / "chart3_10yr_dcf_dscr.png"
    fig.savefig(c3_path, dpi=300)
    plt.close(fig)

    return [c1_path, c2_path, c3_path]


def _set_cell_bg(cell, hex_color: str) -> None:
    shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
    cell._tc.get_or_add_tcPr().append(shading)


def _prevent_row_split(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    trPr.append(OxmlElement("w:cantSplit"))


def _repeat_header_row(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    trPr.append(OxmlElement("w:tblHeader"))


def _add_styled_table(doc: Document, headers: list[str], rows: list[list[str]]) -> None:
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    tbl.style = "Table Grid"
    hdr_cells = tbl.rows[0].cells
    _repeat_header_row(tbl.rows[0])
    _prevent_row_split(tbl.rows[0])
    for i, h in enumerate(headers):
        hdr_cells[i].text = ""
        p = hdr_cells[i].paragraphs[0]
        r = p.add_run(h)
        r.bold = True
        r.font.size = Pt(8.5)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
        _set_cell_bg(hdr_cells[i], "1B365D")

    for r_idx, row_vals in enumerate(rows):
        row = tbl.rows[r_idx + 1]
        _prevent_row_split(row)
        bg = "EEF3F8" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_vals):
            cell = row.cells[c_idx]
            cell.text = ""
            p = cell.paragraphs[0]
            run = p.add_run(str(val))
            run.font.size = Pt(8.5)
            run.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)
            _set_cell_bg(cell, bg)
    doc.add_paragraph("")


def generate_om_docx(
    model: OmDealModel,
    output_path: Path,
    audience_mode: AudienceMode = AudienceMode.LP_CAPITAL_RAISE,
    redact_tenant_pii: bool = True,
    reconcile_yr10_payoff: bool = True,
    blind_teaser: bool = False,
) -> Path:
    """Generate styled Select Intelligence Analytics (SIA) Word OM with 3 embedded 300-DPI charts."""
    prof = _audience_profile(audience_mode, model)
    doc = Document()

    for sec in doc.sections:
        sec.top_margin = Inches(0.65)
        sec.bottom_margin = Inches(0.65)
        sec.left_margin = Inches(0.65)
        sec.right_margin = Inches(0.65)
        footer = sec.footer.paragraphs[0]
        footer.text = f"{BRAND_NAME} | PAIO F01-F36-B | Confidential Offering Memorandum — Verify All Figures Independently"
        footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
        for run in footer.runs:
            run.font.size = Pt(8)
            run.font.color.rgb = RGBColor(0x64, 0x74, 0x8B)

    normal_style = doc.styles["Normal"]
    normal_style.font.name = "Calibri"
    normal_style.font.size = Pt(10)

    # Branding Banner
    title_p = doc.add_paragraph()
    r_brand = title_p.add_run("SELECT INTELLIGENCE ANALYTICS (SIA)\n")
    r_brand.bold = True
    r_brand.font.size = Pt(11)
    r_brand.font.color.rgb = RGBColor(0x0F, 0x76, 0x6E)
    deal_heading = model.blind_location if blind_teaser else model.deal_title
    r_title = title_p.add_run(deal_heading)
    r_title.bold = True
    r_title.font.size = Pt(18)
    r_title.font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)

    sub_p = doc.add_paragraph()
    sub_text = model.blind_location if blind_teaser else model.subtitle
    r_sub = sub_p.add_run(f"{prof['badge']} | PAIO Multi-Framework Synthesis (F01-F36-B)\n{sub_text}")
    r_sub.font.size = Pt(9.5)
    r_sub.font.color.rgb = RGBColor(0x47, 0x55, 0x69)

    # 1. Executive Thesis
    h1 = doc.add_heading("1. Executive Investment Thesis & Key Capitalization", level=1)
    h1.runs[0].font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)
    doc.add_paragraph(prof["lead_thesis"])

    yr10_cf = model.yr10_audit.reconciled_yr10_levered_cf if reconcile_yr10_payoff else model.yr10_audit.raw_yr10_levered_cf
    irr_val = model.yr10_audit.reconciled_irr_pct if reconcile_yr10_payoff else model.yr10_audit.raw_irr_pct
    em_val = model.yr10_audit.reconciled_equity_multiple if reconcile_yr10_payoff else model.yr10_audit.raw_equity_multiple

    exec_rows = [
        [prof["headline_basis_label"], f"${prof['headline_basis_usd']:,.0f}", f"${prof['headline_basis_usd'] / model.total_units:,.0f} / Unit"],
        ["Portfolio Footprint", f"{model.total_units} Units | {model.total_gross_sf:,.0f} Gross SF", f"{model.physical_occupancy_pct:.1f}% Physical Occupancy"],
        ["Year 1 Normalized NOI (Institutional)", f"${model.yr1_noi_institutional:,.0f}", f"{model.yr1_dscr_target:.2f}x Target DSCR ({model.yr1_dscr_ask:.2f}x at Ask)"],
        ["Year 2 Stabilized NOI (Tax Fix + Std Rates)", f"${model.yr2_noi_institutional:,.0f}", f"{model.yr2_dscr_target:.2f}x DSCR | {model.yr2_coc_target_pct:.2f}% CoC"],
        ["Year 3 Market Convergence NOI", f"${model.yr3_noi_institutional:,.0f}", f"{model.yr3_noi_institutional / model.target_price * 100:.2f}% Yield on Target"],
        [f"10-Year Levered Exit ({'Reconciled' if reconcile_yr10_payoff else 'Raw'})", f"Yr 10 CF ${yr10_cf:,.0f}", f"{irr_val:.2f}% IRR | {em_val:.2f}x Equity Multiple"],
    ]
    if not prof["hide_buyer_ceiling"]:
        exec_rows.append(["Debt Structure (75% LTV on Target)", f"${model.loan_amount:,.0f} @ {model.interest_rate_pct:.2f}%", f"{model.amortization_years}-Yr Amort (${model.annual_debt_service:,.0f}/yr)"])
    _add_styled_table(doc, ["Executive Metric", "Headline Value", "Underwriting Context"], exec_rows)

    # 2. Facility Allocation & Charts
    h2 = doc.add_heading("2. Portfolio Facility Breakdown & 6 Core SIA Catalysts", level=1)
    h2.runs[0].font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)
    fac_rows = []
    for i, f in enumerate(model.facilities):
        fname = f"Facility {i + 1} (Withheld Pre-NDA)" if blind_teaser else f"{f.name} ({f.address})"
        fac_rows.append([
            fname,
            f"{f.units} / {f.gross_sf:,.0f} SF",
            f"${f.seller_ask:,.0f}",
            f"${f.target_allocation:,.0f}" if not prof["hide_buyer_ceiling"] else "Contact Broker",
            f"${f.seller_2026_noi:,.0f}",
            f"${f.sia_yr2_noi:,.0f}",
        ])
    _add_styled_table(
        doc,
        ["Facility", "Units / Gross SF", "Seller Ask", "SIA Target Alloc.", "Seller 2026 NOI", "SIA Yr 2 NOI"],
        fac_rows,
    )

    for finding in model.forensic_findings:
        p = doc.add_paragraph(style="List Bullet")
        r = p.add_run(f"{finding.title}: ")
        r.bold = True
        p.add_run(finding.detail)

    with tempfile.TemporaryDirectory(prefix="sia_om_charts_") as tmp_dir:
        chart_paths = _generate_charts(model, Path(tmp_dir), reconcile_yr10_payoff=reconcile_yr10_payoff, blind_teaser=blind_teaser)
        for cap, cp in zip(
            [
                "Exhibit A: Facility-Level Seller 2026 NOI vs. SIA Stabilized Year 2 NOI",
                "Exhibit B: Missouri Valley / Blair / Council Bluffs Street-Rate Comp Ladder",
                "Exhibit C: 10-Year Institutional NOI, Levered Operating Cash Flow & DSCR Trajectory",
            ],
            chart_paths,
        ):
            doc.add_picture(str(cp), width=Inches(6.8))
            cp_p = doc.add_paragraph(cap)
            cp_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            cp_p.runs[0].italic = True
            cp_p.runs[0].font.size = Pt(8.5)

    # 3. Storable Easy Cash Verification & Regional Comps
    h3 = doc.add_heading("3. Storable Easy YTD Cash Verification & Regional Rate Comps", level=1)
    h3.runs[0].font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)
    se_rows = [
        [
            "Facility Account (Redacted)" if blind_teaser else r.account,
            f"${r.total_10mo:,.2f}",
            f"${r.annualized_run_rate:,.0f}",
            f"${r.seller_2026_est:,.0f}",
            f"${r.variance:+,.0f}",
            r.conclusion,
        ]
        for r in model.storable_easy
    ]
    _add_styled_table(
        doc,
        ["Storable Easy Account", "10-Mo Collected", "Ann. Run-Rate", "Seller Est.", "Variance", "Audit Conclusion"],
        se_rows,
    )

    comp_rows = [
        [c.facility, c.location, f"${c.rate_6x9:.0f}", f"${c.rate_10x20:.0f}", f"${c.rate_10x24:.0f}", f"${c.rate_11x30:.0f}"]
        for c in model.regional_comps
    ]
    _add_styled_table(doc, ["Facility / Benchmark", "Location", "6x9 / 5x10", "10x20", "10x24", "11x30"], comp_rows)

    # 4. Forensic Audit Gates: Delinquency PII Redaction & Year 10 Payoff Reconciliation
    h4 = doc.add_heading("4. SIA F21 Pre-Publication Forensic & Privacy Gates", level=1)
    h4.runs[0].font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)
    doc.add_paragraph(
        f"Year 10 Loan-Payoff Sign Audit ({'RECONCILED' if reconcile_yr10_payoff else 'RAW UPLOADED'}): "
        + model.yr10_audit.explanation
    )
    doc.add_paragraph(
        f"Delinquency Audit Ledger ({'PII REDACTED' if redact_tenant_pii else 'UNREDACTED INTERNAL'} — "
        f"14 Units / {model.delinquency_total_sf:,.0f} SF / ${model.delinquency_total_usd:,.0f} Past Due):"
    )
    delinq_rows = [
        [
            f"Fac {d.facility[:1]}" if blind_teaser else d.facility,
            d.unit_number,
            d.unit_size,
            d.tenant_display if redact_tenant_pii else d.tenant_raw,
            f"${d.contract_rate:.0f} -> ${d.standard_rate:.0f}",
            f"${d.past_due_amount:,.0f}",
            d.remedy,
        ]
        for d in model.delinquencies
    ]
    _add_styled_table(
        doc,
        ["Facility", "Unit", "Size", "Tenant Identifier", "Rate Gap", "Past Due", "Iowa Code Ch. 578A Remedy"],
        delinq_rows,
    )

    # 5. Tax Rollback Moat, Zone AE & Tri-Case
    h5 = doc.add_heading("5. Harrison County 4-Parcel Tax Rollback Moat, FEMA Zone AE & F36-B Tri-Case", level=1)
    h5.runs[0].font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)
    tax_rows = [
        [
            "Parcel (Withheld Pre-NDA)" if blind_teaser else t.property_name,
            "Withheld" if blind_teaser else t.parcel_id,
            f"${t.av_2025:,.0f}",
            f"${t.net_taxable_2025:,.0f}",
            f"${t.tax_plus_drainage:,.0f}",
            t.fema_zone,
        ]
        for t in model.tax_parcels
    ]
    _add_styled_table(doc, ["Parcel", "Parcel ID", "2025/26 AV", "Net Taxable", "Tax + Drain", "FEMA Flood"], tax_rows)

    tri_src = model.tri_case_reconciled if reconcile_yr10_payoff else model.tri_case_raw
    tri_rows = [
        [
            t.scenario,
            f"{t.weight * 100:.0f}%",
            f"${t.price:,.0f}",
            f"${t.yr2_noi:,.0f}",
            f"{t.yr2_dscr:.2f}x",
            f"{t.irr_pct:.2f}%",
            f"{t.equity_multiple:.2f}x",
        ]
        for t in tri_src
    ]
    _add_styled_table(doc, ["F36-B Scenario", "Weight", "Price", "Yr 2 NOI", "Yr 2 DSCR", "10-Yr IRR", "Equity Mult."], tri_rows)

    disc_p = doc.add_paragraph(NON_ADVISORY_DISCLAIMER)
    disc_p.runs[0].italic = True
    disc_p.runs[0].font.size = Pt(8.5)
    disc_p.runs[0].font.color.rgb = RGBColor(0x64, 0x74, 0x8B)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(output_path)
    return output_path


def generate_om_supplement_xlsx(
    model: OmDealModel,
    output_path: Path,
    redact_tenant_pii: bool = True,
    reconcile_yr10_payoff: bool = True,
) -> Path:
    """
    Generate a 6-tab live-formula OM Financial Supplement `.xlsx` with Year 10 payoff sign
    reconciled (`-$483,101.97` deducted) and Tenant PII redacted. Passes `validate_excel.py`.
    """
    wb = openpyxl.Workbook()
    wb.remove(wb.active)

    navy_fill = PatternFill("solid", fgColor="1B365D")
    ice_fill = PatternFill("solid", fgColor="EEF3F8")
    tot_fill = PatternFill("solid", fgColor="DCE6F1")
    warn_fill = PatternFill("solid", fgColor="FFF4E5")
    thin = Side(style="thin", color="CBD5E1")
    med = Side(style="medium", color="1B365D")
    bdr = Border(left=thin, right=thin, top=thin, bottom=thin)
    bdr_tot = Border(left=thin, right=thin, top=thin, bottom=med)

    f_hdr = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
    f_in = Font(name="Calibri", size=10, color="0000FF")
    f_frm = Font(name="Calibri", size=10, color="000000")
    f_bold = Font(name="Calibri", size=10, bold=True, color="000000")
    f_lnk = Font(name="Calibri", size=10, color="008000")
    f_note = Font(name="Calibri", size=9, italic=True, color="475569")

    fmt_usd = "$#,##0;($#,##0);\"-\""
    fmt_pct = "0.00%"
    fmt_mult = '0.00"x"'
    fmt_int = "#,##0"

    ws1 = wb.create_sheet("1_OM_Exec_Summary")
    ws2 = wb.create_sheet("2_Facility_Allocation_NOI")
    ws3 = wb.create_sheet("3_Unit_Mix_&_Comps")
    ws4 = wb.create_sheet("4_10Yr_DCF_Reconciled")
    ws5 = wb.create_sheet("5_Delinquency_Redacted")
    ws6 = wb.create_sheet("6_Tax_Rollback_&_TriCase")

    def banner(ws, title: str, cols: int) -> None:
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=cols)
        c = ws.cell(1, 1, f"{BRAND_NAME} | {title}")
        c.font = Font(name="Calibri", size=13, bold=True, color="FFFFFF")
        c.fill = navy_fill
        ws.row_dimensions[1].height = 24

    def tbl_hdr(ws, row: int, headers: list[str]) -> None:
        for i, h in enumerate(headers, start=1):
            c = ws.cell(row, i, h)
            c.font = f_hdr
            c.fill = navy_fill
            c.border = bdr
            c.alignment = Alignment(horizontal="center" if i > 1 else "left", vertical="center")

    # Tab 2: Facility Allocation
    banner(ws2, "FACILITY BREAKDOWN & VALUATION ALLOCATION", 7)
    tbl_hdr(ws2, 3, ["Facility", "Units", "Gross SF", "Seller Ask ($)", "SIA Target Alloc ($)", "Seller 2026 NOI ($)", "SIA Yr 2 NOI ($)"])
    for idx, fac in enumerate(model.facilities, start=4):
        ws2.cell(idx, 1, f"{fac.name} ({fac.address})").font = f_in
        ws2.cell(idx, 2, fac.units).font = f_in
        ws2.cell(idx, 3, fac.gross_sf).font = f_in
        ws2.cell(idx, 4, fac.seller_ask).font = f_in
        ws2.cell(idx, 5, f"=D{idx}/$D$8*'1_OM_Exec_Summary'!$B$5").font = f_lnk
        ws2.cell(idx, 6, fac.seller_2026_noi).font = f_in
        ws2.cell(idx, 7, fac.sia_yr2_noi).font = f_in
        ws2.cell(idx, 2).number_format = fmt_int
        ws2.cell(idx, 3).number_format = fmt_int
        for ci in (4, 5, 6, 7):
            ws2.cell(idx, ci).number_format = fmt_usd
        for ci in range(1, 8):
            ws2.cell(idx, ci).border = bdr
    ws2.cell(8, 1, "PORTFOLIO TOTAL").font = f_bold
    for ci, fmt in [(2, fmt_int), (3, fmt_int), (4, fmt_usd), (5, fmt_usd), (6, fmt_usd), (7, fmt_usd)]:
        cl = get_column_letter(ci)
        c = ws2.cell(8, ci, f"=SUM({cl}4:{cl}7)")
        c.font = f_bold
        c.number_format = fmt
    for ci in range(1, 8):
        ws2.cell(8, ci).fill = tot_fill
        ws2.cell(8, ci).border = bdr_tot

    # Tab 3: Unit Mix & Comps
    banner(ws3, "PORTFOLIO UNIT MIX & REGIONAL STREET-RATE COMPS", 7)
    tbl_hdr(ws3, 3, ["Facility", "Unit Type", "Units", "In-Place Rent", "Std Rate", "In-Place Monthly ($)", "Std Monthly ($)"])
    for idx, u in enumerate(model.unit_mix, start=4):
        ws3.cell(idx, 1, u.facility).font = f_in
        ws3.cell(idx, 2, u.unit_type).font = f_in
        ws3.cell(idx, 3, u.total_units).font = f_in
        ws3.cell(idx, 4, u.in_place_avg_rent).font = f_in
        ws3.cell(idx, 5, u.standard_rate).font = f_in
        ws3.cell(idx, 6, u.in_place_monthly_rev).font = f_in
        ws3.cell(idx, 7, f"=C{idx}*E{idx}").font = f_frm
        ws3.cell(idx, 3).number_format = fmt_int
        for ci in (4, 5, 6, 7):
            ws3.cell(idx, ci).number_format = fmt_usd
        for ci in range(1, 8):
            ws3.cell(idx, ci).border = bdr
    tr3 = 4 + len(model.unit_mix)
    ws3.cell(tr3, 1, "PORTFOLIO TOTAL").font = f_bold
    ws3.cell(tr3, 3, f"=SUM(C4:C{tr3-1})").font = f_bold
    ws3.cell(tr3, 6, f"=SUM(F4:F{tr3-1})").font = f_bold
    ws3.cell(tr3, 7, f"=SUM(G4:G{tr3-1})").font = f_bold
    ws3.cell(tr3, 3).number_format = fmt_int
    ws3.cell(tr3, 6).number_format = fmt_usd
    ws3.cell(tr3, 7).number_format = fmt_usd
    for ci in range(1, 8):
        ws3.cell(tr3, ci).fill = tot_fill
        ws3.cell(tr3, ci).border = bdr_tot

    # Tab 4: 10-Yr DCF Reconciled (exact Yr 10 loan payoff sign reconciliation!)
    banner(ws4, "10-YEAR DCF (YEAR 10 LOAN PAYOFF SIGN RECONCILED)", 12)
    tbl_hdr(ws4, 3, ["Cash Flow Line Item", "Year 0"] + [f"Year {y}" for y in range(1, 11)])
    row_specs = [
        (4, "Effective Gross Income (EGI)", model.dcf_egi, fmt_usd),
        (5, "Total Operating Expenses", model.dcf_opex, fmt_usd),
    ]
    for r_i, lbl, vals, nfmt in row_specs:
        ws4.cell(r_i, 1, lbl).font = f_frm
        for ci, v in enumerate(vals, start=2):
            c = ws4.cell(r_i, ci, v)
            c.font = f_in
            c.number_format = nfmt
            c.border = bdr
    # Row 6: NOI = EGI - OpEx
    ws4.cell(6, 1, "Net Operating Income (NOI)").font = f_bold
    for ci in range(2, 13):
        cl = get_column_letter(ci)
        c = ws4.cell(6, ci, f"={cl}4-{cl}5")
        c.font = f_bold
        c.number_format = fmt_usd
        c.fill = ice_fill
        c.border = bdr
    # Row 7: Senior Debt Service
    ws4.cell(7, 1, "Annual Senior Debt Service (P&I)").font = f_frm
    ws4.cell(7, 2, 0).font = f_in
    ws4.cell(7, 2).number_format = fmt_usd
    for ci in range(3, 13):
        c = ws4.cell(7, ci, "='1_OM_Exec_Summary'!$B$12")
        c.font = f_lnk
        c.number_format = fmt_usd
        c.border = bdr
    # Row 8: Levered Op CF
    ws4.cell(8, 1, "Levered Operating Cash Flow").font = f_frm
    for ci in range(2, 13):
        cl = get_column_letter(ci)
        c = ws4.cell(8, ci, f"={cl}6-{cl}7")
        c.font = f_frm
        c.number_format = fmt_usd
        c.border = bdr
    # Row 9: Unlevered Exit Proceeds Net
    ws4.cell(9, 1, "Acquisition / Net Exit Proceeds").font = f_frm
    for ci, v in enumerate(model.dcf_unlevered_exit_net, start=2):
        c = ws4.cell(9, ci, v)
        c.font = f_in
        c.number_format = fmt_usd
        c.border = bdr
    # Row 10: Senior Loan Funding / Payoff (NEGATIVE at Yr 10 when reconciled!)
    ws4.cell(10, 1, "Senior Loan Proceeds / (Payoff at Exit)").font = f_bold
    ws4.cell(10, 2, "='1_OM_Exec_Summary'!$B$9").font = f_lnk
    ws4.cell(10, 2).number_format = fmt_usd
    for ci in range(3, 12):
        ws4.cell(10, ci, 0).font = f_in
        ws4.cell(10, ci).number_format = fmt_usd
    if reconcile_yr10_payoff:
        ws4.cell(10, 12, "=FV('1_OM_Exec_Summary'!$B$10/12,120,-'1_OM_Exec_Summary'!$B$12/12,'1_OM_Exec_Summary'!$B$9)").font = f_lnk
    else:
        ws4.cell(10, 12, "=-1*FV('1_OM_Exec_Summary'!$B$10/12,120,-'1_OM_Exec_Summary'!$B$12/12,'1_OM_Exec_Summary'!$B$9)").font = f_lnk
    ws4.cell(10, 12).number_format = fmt_usd
    for ci in range(1, 13):
        ws4.cell(10, ci).border = bdr
    # Row 11: Total Levered Cash Flow
    ws4.cell(11, 1, "TOTAL LEVERED CASH FLOW STREAM").font = f_bold
    ws4.cell(11, 2, "=-'1_OM_Exec_Summary'!$B$8").font = f_lnk
    ws4.cell(11, 2).number_format = fmt_usd
    for ci in range(3, 13):
        cl = get_column_letter(ci)
        c = ws4.cell(11, ci, f"={cl}8+{cl}9+{cl}10")
        c.font = f_bold
        c.number_format = fmt_usd
    for ci in range(1, 13):
        ws4.cell(11, ci).fill = tot_fill
        ws4.cell(11, ci).border = bdr_tot
    # Row 12: DSCR
    ws4.cell(12, 1, "Annual DSCR (x)").font = f_frm
    ws4.cell(12, 2, 0).font = f_in
    for ci in range(3, 13):
        cl = get_column_letter(ci)
        c = ws4.cell(12, ci, f"=IF({cl}7=0,0,{cl}6/{cl}7)")
        c.font = f_frm
        c.number_format = fmt_mult
        c.border = bdr
    # Summary KPIs on Tab 4 (Rows 14..15)
    ws4.cell(14, 1, "10-Year Levered IRR (%)").font = f_bold
    ws4.cell(14, 2, "=IRR(B11:L11)").font = f_bold
    ws4.cell(14, 2).number_format = fmt_pct
    ws4.cell(15, 1, "10-Year Equity Multiple (x)").font = f_bold
    ws4.cell(15, 2, "=SUM(C11:L11)/(-B11)").font = f_bold
    ws4.cell(15, 2).number_format = fmt_mult

    # Tab 5: Delinquency Ledger (Redacted PII)
    banner(ws5, "DELINQUENCY & AUDIT LEDGER (F21 PRIVACY-GATED)", 7)
    tbl_hdr(ws5, 3, ["Facility", "Unit #", "Size", "NRSF", "Tenant Identifier", "Past Due ($)", "SIA Remedy"])
    for idx, d in enumerate(model.delinquencies, start=4):
        ws5.cell(idx, 1, d.facility).font = f_in
        ws5.cell(idx, 2, d.unit_number).font = f_in
        ws5.cell(idx, 3, d.unit_size).font = f_in
        ws5.cell(idx, 4, d.nrsf).font = f_in
        ws5.cell(idx, 5, d.tenant_display if redact_tenant_pii else d.tenant_raw).font = f_in
        ws5.cell(idx, 6, d.past_due_amount).font = f_in
        ws5.cell(idx, 7, d.remedy).font = f_note
        ws5.cell(idx, 4).number_format = fmt_int
        ws5.cell(idx, 6).number_format = fmt_usd
        for ci in range(1, 8):
            ws5.cell(idx, ci).border = bdr
    tr5 = 4 + len(model.delinquencies)
    ws5.cell(tr5, 1, "TOTAL DELINQUENT UNITS").font = f_bold
    ws5.cell(tr5, 4, f"=SUM(D4:D{tr5-1})").font = f_bold
    ws5.cell(tr5, 6, f"=SUM(F4:F{tr5-1})").font = f_bold
    ws5.cell(tr5, 4).number_format = fmt_int
    ws5.cell(tr5, 6).number_format = fmt_usd
    for ci in range(1, 8):
        ws5.cell(tr5, ci).fill = tot_fill
        ws5.cell(tr5, ci).border = bdr_tot

    # Tab 6: Tax Rollback & Tri-Case
    banner(ws6, "HARRISON COUNTY 4-PARCEL TAX ROLLBACK & F36-B TRI-CASE", 7)
    tbl_hdr(ws6, 3, ["Parcel", "2025/26 AV", "Tier-1 Rollback ($150k@44.53%)", "Tier-2 Excess (@90%)", "Net Taxable Est.", "Tax + Drain ($)", "FEMA Flood"])
    for idx, t in enumerate(model.tax_parcels, start=4):
        ws6.cell(idx, 1, t.property_name).font = f_in
        ws6.cell(idx, 2, t.av_2025).font = f_in
        ws6.cell(idx, 3, f"=MIN(B{idx},150000)*0.445347").font = f_frm
        ws6.cell(idx, 4, f"=MAX(0,B{idx}-150000)*0.90").font = f_frm
        ws6.cell(idx, 5, f"=C{idx}+D{idx}").font = f_frm
        ws6.cell(idx, 6, t.tax_plus_drainage).font = f_in
        ws6.cell(idx, 7, t.fema_zone).font = f_note
        for ci in (2, 3, 4, 5, 6):
            ws6.cell(idx, ci).number_format = fmt_usd
        for ci in range(1, 8):
            ws6.cell(idx, ci).border = bdr
    ws6.cell(8, 1, "4-PARCEL TOTAL").font = f_bold
    for ci in (2, 3, 4, 5, 6):
        cl = get_column_letter(ci)
        c = ws6.cell(8, ci, f"=SUM({cl}4:{cl}7)")
        c.font = f_bold
        c.number_format = fmt_usd
    for ci in range(1, 8):
        ws6.cell(8, ci).fill = tot_fill
        ws6.cell(8, ci).border = bdr_tot

    tbl_hdr(ws6, 10, ["F36-B Scenario", "Weight", "Price ($)", "Yr 2 NOI ($)", "Yr 2 DSCR", "10-Yr IRR", "Equity Mult."])
    tri_src = model.tri_case_reconciled if reconcile_yr10_payoff else model.tri_case_raw
    for idx, tr in enumerate(tri_src, start=11):
        ws6.cell(idx, 1, tr.scenario).font = f_frm
        ws6.cell(idx, 2, tr.weight).font = f_in
        ws6.cell(idx, 3, tr.price).font = f_in
        ws6.cell(idx, 4, tr.yr2_noi).font = f_in
        ws6.cell(idx, 5, tr.yr2_dscr).font = f_in
        ws6.cell(idx, 6, "= '4_10Yr_DCF_Reconciled'!B14".strip() if idx == 12 else tr.irr_pct / 100.0).font = f_lnk if idx == 12 else f_in
        ws6.cell(idx, 7, "='4_10Yr_DCF_Reconciled'!B15" if idx == 12 else tr.equity_multiple).font = f_lnk if idx == 12 else f_in
        ws6.cell(idx, 2).number_format = fmt_pct
        ws6.cell(idx, 3).number_format = fmt_usd
        ws6.cell(idx, 4).number_format = fmt_usd
        ws6.cell(idx, 5).number_format = fmt_mult
        ws6.cell(idx, 6).number_format = fmt_pct
        ws6.cell(idx, 7).number_format = fmt_mult
        for ci in range(1, 8):
            ws6.cell(idx, ci).border = bdr
    ws6.cell(14, 1, "EXPECTED VALUE E[V]").font = f_bold
    ws6.cell(14, 2, "=SUM(B11:B13)").font = f_bold
    ws6.cell(14, 2).number_format = fmt_pct
    for ci, fmt in [(3, fmt_usd), (4, fmt_usd), (5, fmt_mult), (6, fmt_pct), (7, fmt_mult)]:
        cl = get_column_letter(ci)
        c = ws6.cell(14, ci, f"=SUMPRODUCT($B$11:$B$13,{cl}11:{cl}13)")
        c.font = f_bold
        c.number_format = fmt
    for ci in range(1, 8):
        ws6.cell(14, ci).fill = tot_fill
        ws6.cell(14, ci).border = bdr_tot

    # Tab 1: Executive Summary (linked to Tabs 2, 4, 6)
    banner(ws1, f"OM FINANCIAL SUPPLEMENT — {model.deal_title.upper()}", 4)
    tbl_hdr(ws1, 3, ["Capitalization & Credit Metric", "Value", "Units / Basis", "Source Link"])
    exec_inputs = [
        (4, "Seller Asking Price ($)", model.asking_price, fmt_usd, f_in, "Portfolio Ask"),
        (5, "SIA Target Acquisition Price ($)", model.target_price, fmt_usd, f_in, "Base Case Offer"),
        (6, "Closing Costs & Immediate CapEx ($)", model.closing_costs + model.immediate_capex, fmt_usd, f_in, "2% Closing + $18.5K"),
        (7, "Total Capitalized Cost ($)", "=B5+B6", fmt_usd, f_frm, "All-In Basis"),
        (8, "Sponsor Cash Equity Required ($)", "=B7-B9", fmt_usd, f_frm, "Down Payment + CapEx"),
        (9, "Senior Loan Principal (75% LTV)", "=B5*0.75", fmt_usd, f_frm, "Track A Debt"),
        (10, "Interest Rate (Fixed %)", model.interest_rate_pct / 100.0, fmt_pct, f_in, "5-Yr Bank / Seller Note"),
        (11, "Amortization (Years)", model.amortization_years, fmt_int, f_in, "Monthly P&I"),
        (12, "Annual Senior Debt Service ($)", "=-PMT(B10/12,B11*12,B9)*12", fmt_usd, f_frm, "Live PMT Formula"),
        (13, "Year 1 Normalized NOI ($)", "='4_10Yr_DCF_Reconciled'!C6", fmt_usd, f_lnk, "Tab 4 Yr 1"),
        (14, "Year 2 Stabilized NOI ($)", "='4_10Yr_DCF_Reconciled'!D6", fmt_usd, f_lnk, "Tab 4 Yr 2"),
        (15, "Year 1 Target DSCR (x)", "=B13/B12", fmt_mult, f_frm, "Covenant >= 1.25x"),
        (16, "Year 2 Stabilized DSCR (x)", "=B14/B12", fmt_mult, f_frm, "Post-Tax & Lien Fix"),
        (17, "10-Year Levered IRR (Reconciled)", "='4_10Yr_DCF_Reconciled'!B14", fmt_pct, f_lnk, "Tab 4 Live IRR"),
        (18, "10-Year Equity Multiple (Reconciled)", "='4_10Yr_DCF_Reconciled'!B15", fmt_mult, f_lnk, "Tab 4 Live EM"),
        (19, "F36-B Expected E[IRR]", "='6_Tax_Rollback_&_TriCase'!F14", fmt_pct, f_lnk, "Tab 6 Weighted"),
    ]
    for r_i, lbl, val, nfmt, fnt, note in exec_inputs:
        ws1.cell(r_i, 1, lbl).font = f_bold if r_i in (5, 8, 12, 17, 18) else f_frm
        c = ws1.cell(r_i, 2, val)
        c.font = fnt
        c.number_format = nfmt
        ws1.cell(r_i, 3, note).font = f_note
        ws1.cell(r_i, 4, "SIA Live Formula" if isinstance(val, str) and val.startswith("=") else "Verified Input").font = f_note
        for ci in range(1, 5):
            ws1.cell(r_i, ci).border = bdr
            if r_i in (17, 18):
                ws1.cell(r_i, ci).fill = warn_fill

    for ws in wb.worksheets:
        ws.freeze_panes = "A4"
        ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        for col in ws.columns:
            col_l = get_column_letter(col[0].column)
            w = max(12, max((min(len(str(c.value or "")), 44) for c in col if c.row > 1), default=12) + 4)
            ws.column_dimensions[col_l].width = w

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)
    return output_path


def _escape_prose_dollars(text: str) -> str:
    """Escape every literal '$' in markdown prose as '\\$' while keeping code spans bare."""
    lines_out: list[str] = []
    in_fence = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_fence = not in_fence
            lines_out.append(line)
            continue
        if in_fence:
            lines_out.append(line)
            continue
        # Split on backtick inline spans; only escape outside backticks
        parts = re.split(r"(`[^`]*`)", line)
        for i in range(0, len(parts), 2):
            parts[i] = re.sub(r"(?<!\\)\$", r"\\$", parts[i])
        lines_out.append("".join(parts))
    return "\n".join(lines_out) + "\n"


def render_om_markdown(
    model: OmDealModel,
    audience_mode: AudienceMode = AudienceMode.LP_CAPITAL_RAISE,
    redact_tenant_pii: bool = True,
    reconcile_yr10_payoff: bool = True,
    blind_teaser: bool = False,
) -> str:
    """Render complete KaTeX-safe Markdown Offering Memorandum (all prose '$' escaped as '\\$')."""
    prof = _audience_profile(audience_mode, model)
    yr10_cf = model.yr10_audit.reconciled_yr10_levered_cf if reconcile_yr10_payoff else model.yr10_audit.raw_yr10_levered_cf
    irr_val = model.yr10_audit.reconciled_irr_pct if reconcile_yr10_payoff else model.yr10_audit.raw_irr_pct
    em_val = model.yr10_audit.reconciled_equity_multiple if reconcile_yr10_payoff else model.yr10_audit.raw_equity_multiple

    title = model.blind_location if blind_teaser else model.deal_title
    loc = model.blind_location if blind_teaser else model.subtitle
    entity = model.blind_entity_name if blind_teaser else model.entity_name

    lines = [
        f"# SELECT INTELLIGENCE ANALYTICS (SIA) — {prof['badge']}",
        "",
        f"## {title}",
        f"> **PAIO Multi-Framework Synthesis (`F01-F36-B`)** | **Sponsor/Entity:** {entity} | **Location:** {loc}",
        "",
        "## 1. Executive Thesis & Key Metrics",
        "",
        prof["lead_thesis"],
        "",
        "| Executive Metric | Value | Underwriting Basis |",
        "| :--- | :--- | :--- |",
        f"| **{prof['headline_basis_label']}** | ${prof['headline_basis_usd']:,.0f} | ${prof['headline_basis_usd']/model.total_units:,.0f}/Unit ({model.total_units} Units, {model.total_gross_sf:,.0f} Gross SF) |",
        f"| **Physical Occupancy** | {model.physical_occupancy_pct:.1f}% | 120/123 units occupied (as of Oct 28, 2026) |",
        f"| **Year 1 Normalized NOI** | ${model.yr1_noi_institutional:,.0f} | {model.yr1_dscr_target:.2f}x DSCR at Target ({model.yr1_dscr_ask:.2f}x at $1.00M Ask) |",
        f"| **Year 2 Stabilized NOI** | ${model.yr2_noi_institutional:,.0f} | {model.yr2_dscr_target:.2f}x DSCR / {model.yr2_coc_target_pct:.2f}% Cash-on-Cash |",
        f"| **10-Year Levered Exit ({'Reconciled' if reconcile_yr10_payoff else 'Raw'})** | Yr 10 CF ${yr10_cf:,.0f} | **{irr_val:.2f}% IRR** / **{em_val:.2f}x Equity Multiple** |",
        "",
        "## 2. Portfolio Facility Breakdown & 6 Core SIA Catalysts",
        "",
        "| Facility | Units / SF | Seller Ask | SIA Target Alloc. | Seller 2026 NOI | SIA Yr 2 NOI |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for i, f in enumerate(model.facilities):
        fname = f"Facility {i+1} (Withheld Pre-NDA)" if blind_teaser else f"{f.name} ({f.address})"
        t_alloc = f"${f.target_allocation:,.0f}" if not prof["hide_buyer_ceiling"] else "Contact Broker"
        lines.append(
            f"| {fname} | {f.units} / {f.gross_sf:,.0f} SF | ${f.seller_ask:,.0f} | {t_alloc} | ${f.seller_2026_noi:,.0f} | ${f.sia_yr2_noi:,.0f} |"
        )
    lines.extend(["", "### Six Quantified Value-Creation & Risk Catalysts", ""])
    for finding in model.forensic_findings:
        lines.append(f"- **{finding.title}:** {finding.detail}")

    lines.extend([
        "",
        "## 3. Storable Easy Cash Verification & Regional Comps",
        "",
        "| Storable Easy Account | 10-Mo Collected | Annualized Run-Rate | Seller 2026 Est. | Variance | Conclusion |",
        "| :--- | :---: | :---: | :---: | :---: | :--- |",
    ])
    for se in model.storable_easy:
        acct = "Account Redacted (Pre-NDA)" if blind_teaser else se.account
        lines.append(
            f"| {acct} | ${se.cash_check_10mo + se.electronic_10mo:,.2f} | ${se.annualized_run_rate:,.0f} | ${se.seller_2026_est:,.0f} | ${se.variance:+,.0f} | {se.conclusion} |"
        )

    lines.extend([
        "",
        "| Competitor / Benchmark | Location | 6x9 / 5x10 | 10x20 Drive-Up | 10x24 / 10x25 | 11x30 |",
        "| :--- | :--- | :---: | :---: | :---: | :---: |",
    ])
    for c in model.regional_comps:
        lines.append(
            f"| {c.facility} | {c.location} | ${c.rate_6x9:.0f} | ${c.rate_10x20:.0f} | ${c.rate_10x24:.0f} | ${c.rate_11x30:.0f} |"
        )

    lines.extend([
        "",
        "## 4. SIA F21 Pre-Publication Forensic & Privacy Gates",
        "",
        f"> [!IMPORTANT]",
        f"> **Year 10 Loan-Payoff Sign Audit:** {model.yr10_audit.explanation}",
        "",
        f"### Delinquent 'Dead Storage' Ledger ({'PII Redacted' if redact_tenant_pii else 'Unredacted'})",
        f"Total: **14 delinquent units** ({model.delinquency_total_sf:,.0f} SF) owing **${model.delinquency_total_usd:,.0f}**; "
        "remedy via Iowa Code Ch. 578A 30-day lien notice and auction cleanout.",
        "",
        "| Facility | Unit | Size | Tenant Identifier | Contract -> Std Rate | Past Due | Remedy |",
        "| :--- | :---: | :---: | :--- | :---: | :---: | :--- |",
    ])
    for d in model.delinquencies:
        fac_s = f"Fac {d.facility[:1]}" if blind_teaser else d.facility
        ten_s = d.tenant_display if redact_tenant_pii else d.tenant_raw
        lines.append(
            f"| {fac_s} | {d.unit_number} | {d.unit_size} | {ten_s} | ${d.contract_rate:.0f} -> ${d.standard_rate:.0f} | ${d.past_due_amount:,.0f} | {d.remedy} |"
        )

    lines.extend([
        "",
        "## 5. Harrison County 4-Parcel Tax Rollback Moat, FEMA Zone AE & Tri-Case",
        "",
        "| Parcel | Parcel ID | 2025/26 AV | Net Taxable | Tax + Drainage | FEMA Zone |",
        "| :--- | :---: | :---: | :---: | :---: | :--- |",
    ])
    for t in model.tax_parcels:
        pname = "Parcel (Withheld Pre-NDA)" if blind_teaser else t.property_name
        pid = "Withheld" if blind_teaser else t.parcel_id
        lines.append(f"| {pname} | `{pid}` | ${t.av_2025:,.0f} | ${t.net_taxable_2025:,.0f} | ${t.tax_plus_drainage:,.0f} | {t.fema_zone} |")

    tri_src = model.tri_case_reconciled if reconcile_yr10_payoff else model.tri_case_raw
    lines.extend([
        "",
        "| F36-B Scenario | Weight | Price | Yr 2 NOI | Yr 2 DSCR | 10-Yr IRR | Equity Multiple |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ])
    for tr in tri_src:
        lines.append(
            f"| {tr.scenario} | {tr.weight*100:.0f}% | ${tr.price:,.0f} | ${tr.yr2_noi:,.0f} | {tr.yr2_dscr:.2f}x | {tr.irr_pct:.2f}% | {tr.equity_multiple:.2f}x |"
        )

    lines.extend(["", "---", "", f"> *{NON_ADVISORY_DISCLAIMER}*"])
    return _escape_prose_dollars("\n".join(lines))
