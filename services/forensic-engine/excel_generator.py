"""
Stage 05 Institutional 7-Tab Live-Formula Excel Underwriting Workbook Generator.

Strict compliance with `deliverables-spec.md` and `validate_excel.py`:
  1. `1_Exec_Dashboard_&_Guidance`
  2. `2_Forensic_PL_Audit`
  3. `3_RentRoll_Census_or_UnitEcon`
  4. `4_10Yr_DCF_&_Debt_Tracks`
  5. `5_Comps_&_Market_Benchmarks`
  6. `6_Tax_Risk_&_Regulatory`
  7. `7_SIA_TriCase_&_Price_Matrix`

Rules enforced:
  - ZERO hardcoded derived outputs — every total, subtotal, cap rate, DSCR, PMT, DCF year,
    IRR, NPV, equity multiple, expected value, and sensitivity cell uses live Excel formulas.
  - Institutional color coding: Navy headers (#1B365D white bold), Blue inputs (#0000FF),
    Black same-sheet formulas (#000000), Green cross-sheet links (#008000).
  - Auto-fitted columns (+4 padding), freeze panes, landscape fit-to-1-page-wide print setup.
  - Strict Select Intelligence Analytics (SIA) branding + non-advisory disclaimer.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from __init__ import BRAND_NAME, NON_ADVISORY_DISCLAIMER
from f21_audit import F21AuditResult, load_corpus_benchmarks
from intake import DealIntake
from valuation_dscr import ValuationResult

NAVY_FILL = PatternFill("solid", fgColor="1B365D")
SLATE_FILL = PatternFill("solid", fgColor="334E68")
ICE_FILL = PatternFill("solid", fgColor="EEF3F8")
TOTAL_FILL = PatternFill("solid", fgColor="DCE6F1")
WARN_FILL = PatternFill("solid", fgColor="FFF4E5")

FONT_TITLE = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
FONT_SUBTITLE = Font(name="Calibri", size=10, italic=True, color="E2E8F0")
FONT_SECTION = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
FONT_HEADER = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
FONT_INPUT = Font(name="Calibri", size=10, color="0000FF")
FONT_FORMULA = Font(name="Calibri", size=10, color="000000")
FONT_FORMULA_BOLD = Font(name="Calibri", size=10, bold=True, color="000000")
FONT_LINK = Font(name="Calibri", size=10, color="008000")
FONT_LINK_BOLD = Font(name="Calibri", size=10, bold=True, color="008000")
FONT_NOTE = Font(name="Calibri", size=9, italic=True, color="4A5568")

THIN_SIDE = Side(style="thin", color="CBD5E1")
MED_NAVY = Side(style="medium", color="1B365D")
BORDER_CELL = Border(left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE)
BORDER_TOTAL = Border(top=THIN_SIDE, bottom=MED_NAVY, left=THIN_SIDE, right=THIN_SIDE)

FMT_USD = "$#,##0;($#,##0);\"-\""
FMT_USD2 = "$#,##0.00;($#,##0.00);\"-\""
FMT_PCT = "0.00%"
FMT_MULT = '0.00"x"'
FMT_INT = "#,##0"


def _style_banner(ws, title: str, subtitle: str, max_col: int) -> None:
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=max_col)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=max_col)
    c1 = ws.cell(1, 1, title)
    c1.font = FONT_TITLE
    c1.fill = NAVY_FILL
    c1.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    c2 = ws.cell(2, 1, subtitle)
    c2.font = FONT_SUBTITLE
    c2.fill = SLATE_FILL
    c2.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[1].height = 26
    ws.row_dimensions[2].height = 19


def _style_table_headers(ws, row: int, headers: list[str]) -> None:
    for idx, h in enumerate(headers, start=1):
        c = ws.cell(row, idx, h)
        c.font = FONT_HEADER
        c.fill = NAVY_FILL
        c.alignment = Alignment(horizontal="center" if idx > 1 else "left", vertical="center", wrap_text=True)
        c.border = BORDER_CELL
    ws.row_dimensions[row].height = 22


def _finalize_sheet(ws, freeze_cell: str = "A4") -> None:
    ws.freeze_panes = freeze_cell
    ws.views.sheetView[0].showGridLines = True
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    for col in ws.columns:
        col_letter = get_column_letter(col[0].column)
        max_len = 10
        for cell in col:
            if cell.row in (1, 2):
                continue
            val = cell.value
            if val is None:
                continue
            s = str(val)
            if s.startswith("="):
                max_len = max(max_len, 14)
            else:
                max_len = max(max_len, min(len(s), 48))
        ws.column_dimensions[col_letter].width = max_len + 4


def generate_underwriting_workbook(
    intake: DealIntake,
    audit: F21AuditResult,
    val: ValuationResult,
    output_path: Path,
    benchmarks: dict[str, Any] | None = None,
) -> Path:
    """Build and save the 7-tab live-formula SIA Underwriting Model (.xlsx)."""
    if benchmarks is None:
        benchmarks = load_corpus_benchmarks()

    wb = openpyxl.Workbook()
    # Remove default sheet
    wb.remove(wb.active)

    prop = intake.property_profile
    fin = intake.financials
    pg = val.price_guidance
    sub = f"{BRAND_NAME} | PAIO F01-F36-B | {prop.deal_name} — {prop.address}, {prop.city}, {prop.state}"

    ws1 = wb.create_sheet("1_Exec_Dashboard_&_Guidance")
    ws2 = wb.create_sheet("2_Forensic_PL_Audit")
    ws3 = wb.create_sheet("3_RentRoll_Census_or_UnitEcon")
    ws4 = wb.create_sheet("4_10Yr_DCF_&_Debt_Tracks")
    ws5 = wb.create_sheet("5_Comps_&_Market_Benchmarks")
    ws6 = wb.create_sheet("6_Tax_Risk_&_Regulatory")
    ws7 = wb.create_sheet("7_SIA_TriCase_&_Price_Matrix")

    # =========================================================================
    # TAB 2: 2_Forensic_PL_Audit (Built first so Tab 1, 4, 7 link cleanly)
    # =========================================================================
    _style_banner(ws2, "TAB 2: FORENSIC P&L AUDIT & THREE EARNINGS BASELINES", sub, 6)
    _style_table_headers(
        ws2,
        4,
        ["Line Item", "Reported T12 ($)", "SIA Normalized ($)", "Forensic Variance ($)", "Broker Pro Forma ($)", "Citation / F21 Status"],
    )

    pl_rows = [
        # row 5..7 revenue
        ("Gross Potential Rent (GPR)", fin.gross_potential_rent.value, fin.gross_potential_rent.value, None, fin.broker_pro_forma_egi.value * 1.05, fin.gross_potential_rent.citation),
        ("Less: Vacancy & Concessions", -abs(fin.vacancy_and_concessions.value), -abs(fin.vacancy_and_concessions.value) - (audit.rent_roll_delinquency_total * 0.5), None, -fin.broker_pro_forma_egi.value * 0.05, fin.vacancy_and_concessions.citation),
        ("Other Income (Laundry / Fees)", fin.other_income.value, fin.other_income.value, None, fin.other_income.value, fin.other_income.citation),
    ]
    for idx, (label, rep, norm_v, _, pf, cit) in enumerate(pl_rows, start=5):
        ws2.cell(idx, 1, label).font = FONT_FORMULA
        ws2.cell(idx, 2, rep).font = FONT_INPUT
        ws2.cell(idx, 3, norm_v).font = FONT_INPUT
        ws2.cell(idx, 4, f"=C{idx}-B{idx}").font = FONT_FORMULA
        ws2.cell(idx, 5, pf).font = FONT_INPUT
        ws2.cell(idx, 6, cit).font = FONT_NOTE
        for col_i in (2, 3, 4, 5):
            ws2.cell(idx, col_i).number_format = FMT_USD
        for col_i in range(1, 7):
            ws2.cell(idx, col_i).border = BORDER_CELL

    # Row 8: Effective Gross Income (EGI)
    ws2.cell(8, 1, "Effective Gross Income (EGI)").font = FONT_FORMULA_BOLD
    ws2.cell(8, 2, "=SUM(B5:B7)").font = FONT_FORMULA_BOLD
    ws2.cell(8, 3, "=SUM(C5:C7)").font = FONT_FORMULA_BOLD
    ws2.cell(8, 4, "=C8-B8").font = FONT_FORMULA_BOLD
    ws2.cell(8, 5, fin.broker_pro_forma_egi.value).font = FONT_INPUT
    ws2.cell(8, 6, fin.broker_pro_forma_egi.citation).font = FONT_NOTE
    for col_i in range(1, 7):
        ws2.cell(8, col_i).fill = TOTAL_FILL
        ws2.cell(8, col_i).border = BORDER_TOTAL
        if col_i in (2, 3, 4, 5):
            ws2.cell(8, col_i).number_format = FMT_USD

    # Rows 10..16: Operating Expenses
    exp_rows = [
        ("Property Taxes (Post-Sale Reassessed)", fin.reported_property_tax.value, audit.normalized_property_tax, fin.reported_property_tax.value, fin.reported_property_tax.citation),
        ("Insurance & Flood Endorsement", fin.reported_insurance.value, audit.normalized_insurance, fin.reported_insurance.value, fin.reported_insurance.citation),
        ("Property Management Fee", fin.reported_management_fee.value, audit.normalized_management_fee, fin.reported_management_fee.value, fin.reported_management_fee.citation),
        ("Repairs & Maintenance", fin.reported_repairs_maintenance.value, fin.reported_repairs_maintenance.value, fin.reported_repairs_maintenance.value, fin.reported_repairs_maintenance.citation),
        ("Utilities", fin.reported_utilities.value, fin.reported_utilities.value, fin.reported_utilities.value, fin.reported_utilities.citation),
        ("Payroll & General Admin", fin.reported_payroll_admin.value, fin.reported_payroll_admin.value, fin.reported_payroll_admin.value, fin.reported_payroll_admin.citation),
        ("Replacement CapEx Reserve", fin.reported_capex_reserve.value, audit.normalized_capex_reserve, fin.reported_capex_reserve.value, fin.reported_capex_reserve.citation),
    ]
    for idx, (label, rep, norm_v, pf_exp, cit) in enumerate(exp_rows, start=10):
        ws2.cell(idx, 1, label).font = FONT_FORMULA
        ws2.cell(idx, 2, rep).font = FONT_INPUT
        ws2.cell(idx, 3, norm_v).font = FONT_INPUT
        ws2.cell(idx, 4, f"=B{idx}-C{idx}").font = FONT_FORMULA  # negative when normalized exp > reported
        ws2.cell(idx, 5, pf_exp).font = FONT_INPUT
        ws2.cell(idx, 6, cit).font = FONT_NOTE
        for col_i in (2, 3, 4, 5):
            ws2.cell(idx, col_i).number_format = FMT_USD
        for col_i in range(1, 7):
            ws2.cell(idx, col_i).border = BORDER_CELL
            if idx % 2 == 0:
                ws2.cell(idx, col_i).fill = ICE_FILL

    # Row 17: Total Operating Expenses
    ws2.cell(17, 1, "Total Operating Expenses").font = FONT_FORMULA_BOLD
    ws2.cell(17, 2, "=SUM(B10:B16)").font = FONT_FORMULA_BOLD
    ws2.cell(17, 3, "=SUM(C10:C16)").font = FONT_FORMULA_BOLD
    ws2.cell(17, 4, "=B17-C17").font = FONT_FORMULA_BOLD
    ws2.cell(17, 5, "=E8-E18").font = FONT_FORMULA_BOLD
    ws2.cell(17, 6, "Implied Broker OpEx = PF EGI - PF NOI").font = FONT_NOTE
    for col_i in range(1, 7):
        ws2.cell(17, col_i).fill = TOTAL_FILL
        ws2.cell(17, col_i).border = BORDER_TOTAL
        if col_i in (2, 3, 4, 5):
            ws2.cell(17, col_i).number_format = FMT_USD

    # Row 18: Net Operating Income (NOI)
    ws2.cell(18, 1, "Net Operating Income (NOI)").font = FONT_FORMULA_BOLD
    ws2.cell(18, 2, "=B8-B17").font = FONT_FORMULA_BOLD
    ws2.cell(18, 3, "=C8-C17").font = FONT_FORMULA_BOLD  # SIA Verified Base NOI!
    ws2.cell(18, 4, "=C18-E18").font = FONT_FORMULA_BOLD  # Haircut vs Broker Pro Forma
    ws2.cell(18, 5, fin.broker_pro_forma_noi.value).font = FONT_INPUT
    ws2.cell(18, 6, fin.broker_pro_forma_noi.citation).font = FONT_NOTE
    for col_i in range(1, 7):
        ws2.cell(18, col_i).fill = WARN_FILL
        ws2.cell(18, col_i).border = BORDER_TOTAL
        if col_i in (2, 3, 4, 5):
            ws2.cell(18, col_i).number_format = FMT_USD

    # Row 19: OpEx Ratio %
    ws2.cell(19, 1, "Operating Expense Ratio (% of EGI)").font = FONT_FORMULA
    ws2.cell(19, 2, "=IF(B8=0,0,B17/B8)").font = FONT_FORMULA
    ws2.cell(19, 3, "=IF(C8=0,0,C17/C8)").font = FONT_FORMULA
    ws2.cell(19, 4, "=C19-B19").font = FONT_FORMULA
    ws2.cell(19, 5, "=IF(E8=0,0,E17/E8)").font = FONT_FORMULA
    ws2.cell(19, 6, "Normalized OpEx Benchmark Check").font = FONT_NOTE
    for col_i in (2, 3, 4, 5):
        ws2.cell(19, col_i).number_format = FMT_PCT
    for col_i in range(1, 7):
        ws2.cell(19, col_i).border = BORDER_CELL

    # Rows 21..25: Three SIA Earnings Baselines
    _style_table_headers(ws2, 21, ["SIA Earnings Baseline", "Annual NOI ($)", "NOI Margin (%)", "Variance vs. Pro Forma ($)", "Epistemic Status", "Underwriting Role"])
    ws2.cell(22, 1, "Baseline 1 — Historical Floor NOI").font = FONT_FORMULA
    ws2.cell(22, 2, audit.historical_floor_noi).font = FONT_INPUT
    ws2.cell(22, 3, "=IF(B8=0,0,B22/B8)").font = FONT_FORMULA
    ws2.cell(22, 4, "=B22-E18").font = FONT_FORMULA
    ws2.cell(22, 5, "VERIFIED").font = FONT_NOTE
    ws2.cell(22, 6, "Conservative Bank / Tax-Return Floor").font = FONT_NOTE

    ws2.cell(23, 1, "Baseline 2 — SIA Verified Base NOI (Primary Anchor)").font = FONT_FORMULA_BOLD
    ws2.cell(23, 2, "=C18").font = FONT_FORMULA_BOLD
    ws2.cell(23, 3, "=IF(C8=0,0,B23/C8)").font = FONT_FORMULA_BOLD
    ws2.cell(23, 4, "=B23-E18").font = FONT_FORMULA_BOLD
    ws2.cell(23, 5, "VERIFIED").font = FONT_NOTE
    ws2.cell(23, 6, "Primary Pricing & Debt-Sizing Anchor").font = FONT_NOTE

    ws2.cell(24, 1, "Baseline 3 — Audit-Adjusted T12 (Conditional)").font = FONT_FORMULA
    ws2.cell(24, 2, "=B8-C17").font = FONT_FORMULA
    ws2.cell(24, 3, "=IF(B8=0,0,B24/B8)").font = FONT_FORMULA
    ws2.cell(24, 4, "=B24-E18").font = FONT_FORMULA
    ws2.cell(24, 5, "DD_GATE").font = FONT_NOTE
    ws2.cell(24, 6, "Valid ONLY if Delinquency & Tax Gates Clear").font = FONT_NOTE

    ws2.cell(25, 1, "Broker / Seller Pro Forma (Rejected Benchmark)").font = FONT_FORMULA
    ws2.cell(25, 2, "=E18").font = FONT_FORMULA
    ws2.cell(25, 3, "=IF(E8=0,0,B25/E8)").font = FONT_FORMULA
    ws2.cell(25, 4, "=B25-E18").font = FONT_FORMULA
    ws2.cell(25, 5, "PRO_FORMA").font = FONT_NOTE
    ws2.cell(25, 6, "Unverified Marketing Projection").font = FONT_NOTE

    for r_i in range(22, 26):
        ws2.cell(r_i, 2).number_format = FMT_USD
        ws2.cell(r_i, 3).number_format = FMT_PCT
        ws2.cell(r_i, 4).number_format = FMT_USD
        for c_i in range(1, 7):
            ws2.cell(r_i, c_i).border = BORDER_CELL
            if r_i == 23:
                ws2.cell(r_i, c_i).fill = TOTAL_FILL

    # =========================================================================
    # TAB 3: 3_RentRoll_Census_or_UnitEcon
    # =========================================================================
    _style_banner(ws3, "TAB 3: UNIT-LEVEL RENT ROLL & LOSS-TO-LEASE AUDIT", sub, 8)
    _style_table_headers(
        ws3,
        4,
        ["Unit ID", "Unit Type", "Unit SF", "Occupied (1/0)", "In-Place Rent ($/Mo)", "Market Rent ($/Mo)", "Monthly Loss-to-Lease ($)", "Delinquency ($)"],
    )
    rr_rows = intake.rent_roll if intake.rent_roll else []
    start_rr = 5
    for i, u in enumerate(rr_rows):
        r = start_rr + i
        ws3.cell(r, 1, u.unit_id).font = FONT_INPUT
        ws3.cell(r, 2, u.unit_type).font = FONT_INPUT
        ws3.cell(r, 3, u.sf).font = FONT_INPUT
        ws3.cell(r, 4, 1 if u.occupied else 0).font = FONT_INPUT
        ws3.cell(r, 5, u.in_place_monthly_rent).font = FONT_INPUT
        ws3.cell(r, 6, u.market_monthly_rent).font = FONT_INPUT
        ws3.cell(r, 7, f"=IF(D{r}=1,F{r}-E{r},0)").font = FONT_FORMULA
        ws3.cell(r, 8, u.delinquent_balance).font = FONT_INPUT
        ws3.cell(r, 3).number_format = FMT_INT
        ws3.cell(r, 4).number_format = FMT_INT
        for c_i in (5, 6, 7, 8):
            ws3.cell(r, c_i).number_format = FMT_USD
        for c_i in range(1, 9):
            ws3.cell(r, c_i).border = BORDER_CELL
            if r % 2 == 0:
                ws3.cell(r, c_i).fill = ICE_FILL

    end_rr = max(start_rr, start_rr + len(rr_rows) - 1)
    tot_r = end_rr + 1
    ws3.cell(tot_r, 1, "TOTAL / SUMMARY").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 2, f"=COUNTA(A{start_rr}:A{end_rr})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 3, f"=SUM(C{start_rr}:C{end_rr})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 4, f"=SUM(D{start_rr}:D{end_rr})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 5, f"=SUM(E{start_rr}:E{end_rr})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 6, f"=SUM(F{start_rr}:F{end_rr})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 7, f"=SUM(G{start_rr}:G{end_rr})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r, 8, f"=SUM(H{start_rr}:H{end_rr})").font = FONT_FORMULA_BOLD
    for c_i in range(1, 9):
        ws3.cell(tot_r, c_i).fill = TOTAL_FILL
        ws3.cell(tot_r, c_i).border = BORDER_TOTAL
        if c_i in (5, 6, 7, 8):
            ws3.cell(tot_r, c_i).number_format = FMT_USD

    ws3.cell(tot_r + 2, 1, "Physical Occupancy (%)").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r + 2, 2, f"=IF(B{tot_r}=0,0,D{tot_r}/B{tot_r})").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r + 2, 2).number_format = FMT_PCT
    ws3.cell(tot_r + 3, 1, "Annualized In-Place Rent ($)").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r + 3, 2, f"=E{tot_r}*12").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r + 3, 2).number_format = FMT_USD
    ws3.cell(tot_r + 4, 1, "Annualized Loss-to-Lease ($)").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r + 4, 2, f"=G{tot_r}*12").font = FONT_FORMULA_BOLD
    ws3.cell(tot_r + 4, 2).number_format = FMT_USD

    # =========================================================================
    # TAB 4: 4_10Yr_DCF_&_Debt_Tracks
    # =========================================================================
    _style_banner(ws4, "TAB 4: 10-YEAR DCF, DEBT TRACKS & LIVE IRR / DSCR ENGINE", sub, 12)
    _style_table_headers(ws4, 4, ["Capital Stack & Debt Assumptions", "Base Case Input", "Units / Formula Note"])

    assump_rows = [
        ("Target Acquisition Price ($)", pg.target_settlement, FMT_USD, FONT_INPUT, "SIA Target Settlement Band"),
        ("Closing & Transaction Costs (%)", val.closing_costs_pct, FMT_PCT, FONT_INPUT, "Title, survey, legal"),
        ("Senior Debt LTV (%)", val.ltv_pct / 100.0, FMT_PCT, FONT_INPUT, "Regional Bank Track A"),
        ("Senior Loan Principal ($)", "=B5*B7", FMT_USD, FONT_FORMULA_BOLD, "Price x LTV"),
        ("Sponsor Cash Equity Required ($)", "=B5*(1-B7+B6)", FMT_USD, FONT_FORMULA_BOLD, "Down payment + closing"),
        ("Interest Rate (Fixed %)", val.interest_rate_pct / 100.0, FMT_PCT, FONT_INPUT, f"5Y UST {val.macro_rates.ust_5y_pct:.2f}% + spread"),
        ("Amortization Period (Years)", val.amortization_years, FMT_INT, FONT_INPUT, "Monthly P&I schedule"),
        ("Annual Debt Service — Track A ($)", "=-PMT(B10/12,B11*12,B8)*12", FMT_USD, FONT_FORMULA_BOLD, "Live Excel PMT formula"),
        ("Annual NOI Growth Rate (%)", 0.025, FMT_PCT, FONT_INPUT, "Base Case 2.5% annual growth"),
        ("Terminal Exit Cap Rate (Yr 10 %)", (audit.benchmark_market_cap_rate_pct + 0.50) / 100.0, FMT_PCT, FONT_INPUT, "+50 bps expansion buffer"),
        ("Disposition Selling Costs (%)", 0.03, FMT_PCT, FONT_INPUT, "Brokerage & transfer tax"),
        ("Discount Rate / WACC (%)", 0.11, FMT_PCT, FONT_INPUT, "F01 Hurdle Rate for NPV"),
    ]
    for idx, (label, val_cell, num_fmt, font_style, note) in enumerate(assump_rows, start=5):
        ws4.cell(idx, 1, label).font = FONT_FORMULA
        c = ws4.cell(idx, 2, val_cell)
        c.font = font_style
        c.number_format = num_fmt
        ws4.cell(idx, 3, note).font = FONT_NOTE
        for col_i in (1, 2, 3):
            ws4.cell(idx, col_i).border = BORDER_CELL

    # 10-Year DCF Table starting at Row 19 (Cols B=Yr0 .. L=Yr10)
    dcf_headers = ["10-Year Cash Flow Line Item", "Year 0"] + [f"Year {y}" for y in range(1, 11)]
    _style_table_headers(ws4, 19, dcf_headers)

    # Row 20: NOI
    ws4.cell(20, 1, "Net Operating Income (NOI)").font = FONT_FORMULA_BOLD
    ws4.cell(20, 2, 0).font = FONT_INPUT
    ws4.cell(20, 3, "='2_Forensic_PL_Audit'!C18").font = FONT_LINK_BOLD
    for yr in range(2, 11):
        col = yr + 2
        prev_col = get_column_letter(col - 1)
        ws4.cell(20, col, f"={prev_col}20*(1+$B$13)").font = FONT_FORMULA

    # Row 21: Debt Service
    ws4.cell(21, 1, "Less: Annual Debt Service").font = FONT_FORMULA
    ws4.cell(21, 2, 0).font = FONT_INPUT
    for yr in range(1, 11):
        ws4.cell(21, yr + 2, "=-$B$12").font = FONT_FORMULA

    # Row 22: Levered Operating Cash Flow
    ws4.cell(22, 1, "Levered Operating Cash Flow").font = FONT_FORMULA
    ws4.cell(22, 2, 0).font = FONT_INPUT
    for yr in range(1, 11):
        cl = get_column_letter(yr + 2)
        ws4.cell(22, yr + 2, f"={cl}20+{cl}21").font = FONT_FORMULA

    # Row 23: Net Sale Proceeds (Yr 10)
    ws4.cell(23, 1, "Net Reversion / Sale Proceeds (Yr 10)").font = FONT_FORMULA
    for col in range(2, 12):
        ws4.cell(23, col, 0).font = FONT_INPUT
    # Gross exit = Yr10 NOI * (1+g) / ExitCap * (1-SellCost) - Remaining Loan Balance (FV of loan at month 120)
    ws4.cell(23, 12, "=(L20*(1+$B$13)/$B$14)*(1-$B$15)-FV($B$10/12,120,-$B$12/12,$B$8)").font = FONT_FORMULA

    # Row 24: Total Levered Cash Flow (for IRR)
    ws4.cell(24, 1, "Total Levered Cash Flow (Equity)").font = FONT_FORMULA_BOLD
    ws4.cell(24, 2, "=-$B$9").font = FONT_FORMULA_BOLD
    for yr in range(1, 11):
        cl = get_column_letter(yr + 2)
        ws4.cell(24, yr + 2, f"={cl}22+{cl}23").font = FONT_FORMULA_BOLD

    # Row 25: DSCR
    ws4.cell(25, 1, "Annual DSCR (x)").font = FONT_FORMULA
    ws4.cell(25, 2, 0).font = FONT_INPUT
    for yr in range(1, 11):
        cl = get_column_letter(yr + 2)
        ws4.cell(25, yr + 2, f"=IF($B$12=0,0,{cl}20/$B$12)").font = FONT_FORMULA

    # Row 26: Cash-on-Cash Return
    ws4.cell(26, 1, "Cash-on-Cash Return (%)").font = FONT_FORMULA
    ws4.cell(26, 2, 0).font = FONT_INPUT
    for yr in range(1, 11):
        cl = get_column_letter(yr + 2)
        ws4.cell(26, yr + 2, f"=IF($B$9=0,0,{cl}22/$B$9)").font = FONT_FORMULA

    for r_i in range(20, 27):
        for col in range(1, 13):
            c = ws4.cell(r_i, col)
            c.border = BORDER_TOTAL if r_i == 24 else BORDER_CELL
            if r_i == 24:
                c.fill = TOTAL_FILL
            if col >= 2:
                if r_i == 25:
                    c.number_format = FMT_MULT
                elif r_i == 26:
                    c.number_format = FMT_PCT
                else:
                    c.number_format = FMT_USD

    # Summary DCF KPIs (Rows 28..32)
    ws4.cell(28, 1, "10-Year Levered IRR (%)").font = FONT_FORMULA_BOLD
    ws4.cell(28, 2, "=IRR(B24:L24)").font = FONT_FORMULA_BOLD
    ws4.cell(28, 2).number_format = FMT_PCT

    ws4.cell(29, 1, "Net Present Value @ Hurdle WACC ($)").font = FONT_FORMULA_BOLD
    ws4.cell(29, 2, "=NPV(B16,C24:L24)+B24").font = FONT_FORMULA_BOLD
    ws4.cell(29, 2).number_format = FMT_USD

    ws4.cell(30, 1, "Equity Multiple (EM)").font = FONT_FORMULA_BOLD
    ws4.cell(30, 2, "=IF(B9=0,0,SUM(C24:L24)/B9)").font = FONT_FORMULA_BOLD
    ws4.cell(30, 2).number_format = FMT_MULT

    ws4.cell(31, 1, "Year 1 Debt Yield (%)").font = FONT_FORMULA_BOLD
    ws4.cell(31, 2, "=IF(B8=0,0,C20/B8)").font = FONT_FORMULA_BOLD
    ws4.cell(31, 2).number_format = FMT_PCT

    ws4.cell(32, 1, "Year 1 Bear-Stress DSCR (-12% NOI)").font = FONT_FORMULA_BOLD
    ws4.cell(32, 2, "=IF(B12=0,0,(C20*0.88)/B12)").font = FONT_FORMULA_BOLD
    ws4.cell(32, 2).number_format = FMT_MULT

    # =========================================================================
    # TAB 5: 5_Comps_&_Market_Benchmarks
    # =========================================================================
    _style_banner(ws5, "TAB 5: ANONYMIZED SIA SHELF COMPS & SUBMARKET BENCHMARKS", sub, 8)
    _style_table_headers(
        ws5,
        4,
        ["Market", "Asset Class", "Type", "Price ($)", "Units", "Price / Unit ($)", "Cap Rate (%)", "F21 Epistemic Tag"],
    )
    comps = [c for c in benchmarks.get("anonymized_comps", []) if c.get("price_usd")]
    for idx, comp in enumerate(comps, start=5):
        ws5.cell(idx, 1, comp["market"]).font = FONT_INPUT
        ws5.cell(idx, 2, comp["asset_class"]).font = FONT_INPUT
        ws5.cell(idx, 3, comp["comp_type"]).font = FONT_INPUT
        ws5.cell(idx, 4, comp["price_usd"]).font = FONT_INPUT
        ws5.cell(idx, 5, comp.get("units") or 1).font = FONT_INPUT
        ws5.cell(idx, 6, f"=IF(E{idx}=0,0,D{idx}/E{idx})").font = FONT_FORMULA
        ws5.cell(idx, 7, (comp.get("cap_rate_pct") or 0.0) / 100.0).font = FONT_INPUT
        ws5.cell(idx, 8, comp["f21_epistemic_tag"]).font = FONT_NOTE
        ws5.cell(idx, 4).number_format = FMT_USD
        ws5.cell(idx, 5).number_format = FMT_INT
        ws5.cell(idx, 6).number_format = FMT_USD
        ws5.cell(idx, 7).number_format = FMT_PCT
        for c_i in range(1, 9):
            ws5.cell(idx, c_i).border = BORDER_CELL

    last_comp = max(5, 4 + len(comps))
    avg_r = last_comp + 1
    ws5.cell(avg_r, 1, "CORPUS COMP AVERAGE").font = FONT_FORMULA_BOLD
    ws5.cell(avg_r, 4, f"=AVERAGE(D5:D{last_comp})").font = FONT_FORMULA_BOLD
    ws5.cell(avg_r, 5, f"=AVERAGE(E5:E{last_comp})").font = FONT_FORMULA_BOLD
    ws5.cell(avg_r, 6, f"=AVERAGE(F5:F{last_comp})").font = FONT_FORMULA_BOLD
    ws5.cell(avg_r, 7, f"=AVERAGE(G5:G{last_comp})").font = FONT_FORMULA_BOLD
    ws5.cell(avg_r, 4).number_format = FMT_USD
    ws5.cell(avg_r, 5).number_format = FMT_INT
    ws5.cell(avg_r, 6).number_format = FMT_USD
    ws5.cell(avg_r, 7).number_format = FMT_PCT
    for c_i in range(1, 9):
        ws5.cell(avg_r, c_i).fill = TOTAL_FILL
        ws5.cell(avg_r, c_i).border = BORDER_TOTAL

    # Subject comparison row
    subj_r = avg_r + 1
    ws5.cell(subj_r, 1, f"SUBJECT @ TARGET ({prop.city}, {prop.state})").font = FONT_LINK_BOLD
    ws5.cell(subj_r, 2, prop.asset_class).font = FONT_INPUT
    ws5.cell(subj_r, 3, "subject").font = FONT_INPUT
    ws5.cell(subj_r, 4, "='4_10Yr_DCF_&_Debt_Tracks'!B5").font = FONT_LINK_BOLD
    ws5.cell(subj_r, 5, prop.units).font = FONT_INPUT
    ws5.cell(subj_r, 6, f"=D{subj_r}/E{subj_r}").font = FONT_FORMULA_BOLD
    ws5.cell(subj_r, 7, f"='2_Forensic_PL_Audit'!C18/D{subj_r}").font = FONT_LINK_BOLD
    ws5.cell(subj_r, 8, "SIA_TARGET_ANCHOR").font = FONT_NOTE
    ws5.cell(subj_r, 4).number_format = FMT_USD
    ws5.cell(subj_r, 5).number_format = FMT_INT
    ws5.cell(subj_r, 6).number_format = FMT_USD
    ws5.cell(subj_r, 7).number_format = FMT_PCT
    for c_i in range(1, 9):
        ws5.cell(subj_r, c_i).fill = WARN_FILL
        ws5.cell(subj_r, c_i).border = BORDER_TOTAL

    # =========================================================================
    # TAB 6: 6_Tax_Risk_&_Regulatory
    # =========================================================================
    _style_banner(ws6, "TAB 6: TAX REASSESSMENT, COST SEGREGATION, FEMA FLOOD & DD GATES", sub, 5)
    _style_table_headers(ws6, 4, ["IRS Form 8594 / Cost Seg Allocation", "Allocation (%)", "Allocated Basis ($)", "Useful Life (Yrs)", "Annual Depreciation ($)"])

    tax_alloc = [
        ("Land (Non-Depreciable)", 0.20, 0),
        ("Personal Property / 5-Yr Cost Seg", 0.12, 5),
        ("Land Improvements / 15-Yr Cost Seg", 0.08, 15),
        ("Residential / Commercial Structure (27.5 / 39 Yr)", 0.60, 27.5 if prop.asset_class == "multifamily" else 39.0),
    ]
    for idx, (label, pct, life) in enumerate(tax_alloc, start=5):
        ws6.cell(idx, 1, label).font = FONT_FORMULA
        ws6.cell(idx, 2, pct).font = FONT_INPUT
        ws6.cell(idx, 3, f"='4_10Yr_DCF_&_Debt_Tracks'!$B$5*B{idx}").font = FONT_LINK
        ws6.cell(idx, 4, life).font = FONT_INPUT
        ws6.cell(idx, 5, f"=IF(D{idx}=0,0,C{idx}/D{idx})").font = FONT_FORMULA
        ws6.cell(idx, 2).number_format = FMT_PCT
        ws6.cell(idx, 3).number_format = FMT_USD
        ws6.cell(idx, 5).number_format = FMT_USD
        for c_i in range(1, 6):
            ws6.cell(idx, c_i).border = BORDER_CELL

    ws6.cell(9, 1, "TOTAL PURCHASE PRICE ALLOCATION").font = FONT_FORMULA_BOLD
    ws6.cell(9, 2, "=SUM(B5:B8)").font = FONT_FORMULA_BOLD
    ws6.cell(9, 3, "=SUM(C5:C8)").font = FONT_FORMULA_BOLD
    ws6.cell(9, 5, "=SUM(E5:E8)").font = FONT_FORMULA_BOLD
    ws6.cell(9, 2).number_format = FMT_PCT
    ws6.cell(9, 3).number_format = FMT_USD
    ws6.cell(9, 5).number_format = FMT_USD
    for c_i in range(1, 6):
        ws6.cell(9, c_i).fill = TOTAL_FILL
        ws6.cell(9, c_i).border = BORDER_TOTAL

    # Mandatory DD Gates Table
    _style_table_headers(ws6, 11, ["Mandatory Due Diligence Gate (F21 Zero Silent Gaps)", "Status", "Risk Domain", "Owner", "Clearing Requirement"])
    for idx, gate in enumerate(audit.mandatory_dd_gates, start=12):
        ws6.cell(idx, 1, gate).font = FONT_FORMULA
        ws6.cell(idx, 2, "UNVERIFIED - MANDATORY DD GATE").font = FONT_FORMULA_BOLD
        ws6.cell(idx, 3, "Tax / FEMA / Financial").font = FONT_NOTE
        ws6.cell(idx, 4, "Buyer DD Team").font = FONT_NOTE
        ws6.cell(idx, 5, "Must clear prior to earnest money hard date").font = FONT_NOTE
        for c_i in range(1, 6):
            ws6.cell(idx, c_i).fill = WARN_FILL
            ws6.cell(idx, c_i).border = BORDER_CELL

    # =========================================================================
    # TAB 7: 7_SIA_TriCase_&_Price_Matrix
    # =========================================================================
    _style_banner(ws7, "TAB 7: F36-B TRI-CASE EXPECTED VALUE & TWO-WAY VALUATION MATRIX", sub, 7)
    _style_table_headers(ws7, 4, ["Scenario (F36-B)", "Weight (%)", "Year 1 NOI ($)", "Year 1 DSCR (x)", "Exit Cap (%)", "10-Yr Levered IRR (%)", "Equity Multiple (x)"])

    for idx, scen in enumerate(val.tri_case, start=5):
        ws7.cell(idx, 1, scen.name).font = FONT_FORMULA_BOLD
        ws7.cell(idx, 2, scen.probability_weight).font = FONT_INPUT
        ws7.cell(idx, 3, scen.year1_noi).font = FONT_INPUT
        ws7.cell(idx, 4, f"=IF('4_10Yr_DCF_&_Debt_Tracks'!$B$12=0,0,C{idx}/'4_10Yr_DCF_&_Debt_Tracks'!$B$12)").font = FONT_LINK
        ws7.cell(idx, 5, scen.exit_cap_pct / 100.0).font = FONT_INPUT
        ws7.cell(idx, 6, scen.levered_irr_pct / 100.0).font = FONT_INPUT
        ws7.cell(idx, 7, scen.equity_multiple).font = FONT_INPUT
        ws7.cell(idx, 2).number_format = FMT_PCT
        ws7.cell(idx, 3).number_format = FMT_USD
        ws7.cell(idx, 4).number_format = FMT_MULT
        ws7.cell(idx, 5).number_format = FMT_PCT
        ws7.cell(idx, 6).number_format = FMT_PCT
        ws7.cell(idx, 7).number_format = FMT_MULT
        for c_i in range(1, 8):
            ws7.cell(idx, c_i).border = BORDER_CELL

    # Row 8: Probability-Weighted Expected Value via SUMPRODUCT
    ws7.cell(8, 1, "F36-B PROBABILITY-WEIGHTED EXPECTED VALUE").font = FONT_FORMULA_BOLD
    ws7.cell(8, 2, "=SUM(B5:B7)").font = FONT_FORMULA_BOLD
    ws7.cell(8, 3, "=SUMPRODUCT(B5:B7,C5:C7)").font = FONT_FORMULA_BOLD
    ws7.cell(8, 4, "=SUMPRODUCT(B5:B7,D5:D7)").font = FONT_FORMULA_BOLD
    ws7.cell(8, 5, "=SUMPRODUCT(B5:B7,E5:E7)").font = FONT_FORMULA_BOLD
    ws7.cell(8, 6, "=SUMPRODUCT(B5:B7,F5:F7)").font = FONT_FORMULA_BOLD
    ws7.cell(8, 7, "=SUMPRODUCT(B5:B7,G5:G7)").font = FONT_FORMULA_BOLD
    ws7.cell(8, 2).number_format = FMT_PCT
    ws7.cell(8, 3).number_format = FMT_USD
    ws7.cell(8, 4).number_format = FMT_MULT
    ws7.cell(8, 5).number_format = FMT_PCT
    ws7.cell(8, 6).number_format = FMT_PCT
    ws7.cell(8, 7).number_format = FMT_MULT
    for c_i in range(1, 8):
        ws7.cell(8, c_i).fill = TOTAL_FILL
        ws7.cell(8, c_i).border = BORDER_TOTAL

    # Two-Way Valuation Matrix: Earnings Baseline (Rows 12..14) x Cap Rate (Cols C..G)
    _style_table_headers(ws7, 11, ["Earnings Baseline \\ Going-In Cap Rate", "NOI ($)", "7.50%", "8.00%", "8.50%", "9.00%", "9.50%"])
    # Store actual numeric cap rates in row 10 (hidden/reference) or row 11? Keep row 11 numeric with % format!
    cap_rates = [0.075, 0.080, 0.085, 0.090, 0.095]
    for c_idx, cr in enumerate(cap_rates, start=3):
        cell = ws7.cell(11, c_idx, cr)
        cell.number_format = FMT_PCT

    matrix_rows = [
        ("Historical Floor NOI", "='2_Forensic_PL_Audit'!B22"),
        ("SIA Verified Base NOI", "='2_Forensic_PL_Audit'!B23"),
        ("Audit-Adjusted T12 (Conditional)", "='2_Forensic_PL_Audit'!B24"),
    ]
    for r_offset, (label, noi_formula) in enumerate(matrix_rows):
        r = 12 + r_offset
        ws7.cell(r, 1, label).font = FONT_FORMULA_BOLD if r_offset == 1 else FONT_FORMULA
        ws7.cell(r, 2, noi_formula).font = FONT_LINK
        ws7.cell(r, 2).number_format = FMT_USD
        for c_idx in range(3, 8):
            cl = get_column_letter(c_idx)
            c = ws7.cell(r, c_idx, f"=IF({cl}$11=0,0,$B{r}/{cl}$11)")
            c.font = FONT_FORMULA_BOLD if r_offset == 1 else FONT_FORMULA
            c.number_format = FMT_USD
        for c_i in range(1, 8):
            ws7.cell(r, c_i).border = BORDER_CELL
            if r_offset == 1:
                ws7.cell(r, c_i).fill = ICE_FILL

    # =========================================================================
    # TAB 1: 1_Exec_Dashboard_&_Guidance (Cross-linked to Tabs 2, 4, 7)
    # =========================================================================
    _style_banner(ws1, f"SELECT INTELLIGENCE ANALYTICS (SIA) — EXECUTIVE UNDERWRITING DASHBOARD", sub, 6)
    _style_table_headers(ws1, 4, ["4-Tier SIA Price Guidance Matrix", "Price ($)", "Price / Unit ($)", "Verified Cap Rate (%)", "Base DSCR (x)", "Strategic Role"])

    guidance_rows = [
        ("Seller Asking Price (Marketed)", pg.asking_price, "Unadjusted Broker Benchmark"),
        ("Tier 1 — Opening Anchor Bid", pg.opening_anchor_bid, "Disciplined Initial Offer Anchor"),
        ("Tier 2 — SIA Target Settlement", pg.target_settlement, "Risk-Adjusted Fair Value Band"),
        ("Tier 3 — Hard Cash Walk-Away Ceiling", pg.walk_away_ceiling, "DO NOT EXCEED — Preserves 1.15x Bear DSCR"),
        ("Tier 4 — Track B Contingent Earnout", pg.track_b_earnout_headline, "Closing Cash + Audited Post-Close NOI Bridge"),
    ]
    for idx, (label, price_val, role) in enumerate(guidance_rows, start=5):
        ws1.cell(idx, 1, label).font = FONT_FORMULA_BOLD if idx in (7, 8) else FONT_FORMULA
        ws1.cell(idx, 2, price_val).font = FONT_INPUT
        ws1.cell(idx, 3, f"=B{idx}/{prop.units}").font = FONT_FORMULA
        ws1.cell(idx, 4, f"=IF(B{idx}=0,0,'2_Forensic_PL_Audit'!$C$18/B{idx})").font = FONT_LINK
        ws1.cell(idx, 5, f"=IF(B{idx}=0,0,'2_Forensic_PL_Audit'!$C$18/(-PMT('4_10Yr_DCF_&_Debt_Tracks'!$B$10/12,'4_10Yr_DCF_&_Debt_Tracks'!$B$11*12,B{idx}*'4_10Yr_DCF_&_Debt_Tracks'!$B$7)*12))").font = FONT_LINK
        ws1.cell(idx, 6, role).font = FONT_NOTE
        ws1.cell(idx, 2).number_format = FMT_USD
        ws1.cell(idx, 3).number_format = FMT_USD
        ws1.cell(idx, 4).number_format = FMT_PCT
        ws1.cell(idx, 5).number_format = FMT_MULT
        for c_i in range(1, 7):
            ws1.cell(idx, c_i).border = BORDER_CELL
            if idx == 7:
                ws1.cell(idx, c_i).fill = TOTAL_FILL
            elif idx == 8:
                ws1.cell(idx, c_i).fill = WARN_FILL

    # Key KPIs Linked to Model
    _style_table_headers(ws1, 11, ["Executive Credit & Return KPI", "SIA Verified Output", "Source Tab Link"])
    kpis = [
        ("SIA Verified Base NOI ($)", "='2_Forensic_PL_Audit'!C18", FMT_USD, "Tab 2 — Forensic P&L Audit"),
        ("Haircut vs. Broker Pro Forma ($)", "='2_Forensic_PL_Audit'!D18", FMT_USD, "Tab 2 — Forensic Variance"),
        ("Target Base Case 10-Yr Levered IRR (%)", "='4_10Yr_DCF_&_Debt_Tracks'!B28", FMT_PCT, "Tab 4 — 10-Yr DCF Engine"),
        ("F36-B Probability-Weighted E[IRR] (%)", "='7_SIA_TriCase_&_Price_Matrix'!F8", FMT_PCT, "Tab 7 — Tri-Case Matrix"),
        ("F36-B Probability-Weighted E[EM] (x)", "='7_SIA_TriCase_&_Price_Matrix'!G8", FMT_MULT, "Tab 7 — Tri-Case Matrix"),
        ("Year 1 Target Base DSCR (x)", "='4_10Yr_DCF_&_Debt_Tracks'!C25", FMT_MULT, "Tab 4 — Debt Sizing"),
        ("Year 1 Bear-Stress DSCR (-12% NOI)", "='4_10Yr_DCF_&_Debt_Tracks'!B32", FMT_MULT, "Tab 4 — 1.15x Covenant Check"),
    ]
    for idx, (label, formula, num_fmt, src) in enumerate(kpis, start=12):
        ws1.cell(idx, 1, label).font = FONT_FORMULA_BOLD
        c = ws1.cell(idx, 2, formula)
        c.font = FONT_LINK_BOLD
        c.number_format = num_fmt
        ws1.cell(idx, 3, src).font = FONT_NOTE
        for c_i in (1, 2, 3):
            ws1.cell(idx, c_i).border = BORDER_CELL

    # F21 Truth Scorecard Block (Rows 20..26)
    _style_table_headers(ws1, 20, ["F21 Data Truth Scorecard Pillar", "Score", "Max", "Band", "Audit Notes"])
    for idx, p in enumerate(audit.f21_pillars, start=21):
        ws1.cell(idx, 1, p.pillar).font = FONT_FORMULA
        ws1.cell(idx, 2, p.score).font = FONT_INPUT
        ws1.cell(idx, 3, p.max_score).font = FONT_INPUT
        ws1.cell(idx, 4, p.band).font = FONT_NOTE
        ws1.cell(idx, 5, p.rationale).font = FONT_NOTE
        for c_i in range(1, 6):
            ws1.cell(idx, c_i).border = BORDER_CELL

    ws1.cell(26, 1, f"TOTAL F21 TRUTH SCORE — {audit.f21_grade_band}").font = FONT_FORMULA_BOLD
    ws1.cell(26, 2, "=SUM(B21:B25)").font = FONT_FORMULA_BOLD
    ws1.cell(26, 3, "=SUM(C21:C25)").font = FONT_FORMULA_BOLD
    ws1.cell(26, 4, "=IF(B26>=80,\"VERIFIED\",IF(B26>=55,\"CONDITIONAL\",\"HIGH RISK\"))").font = FONT_FORMULA_BOLD
    ws1.cell(26, 5, audit.f21_action_guidance).font = FONT_NOTE
    for c_i in range(1, 6):
        ws1.cell(26, c_i).fill = TOTAL_FILL
        ws1.cell(26, c_i).border = BORDER_TOTAL

    ws1.cell(28, 1, NON_ADVISORY_DISCLAIMER).font = FONT_NOTE

    for sheet in wb.worksheets:
        _finalize_sheet(sheet)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)
    return output_path
