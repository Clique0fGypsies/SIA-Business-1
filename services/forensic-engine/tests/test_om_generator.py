"""Tests for Select Intelligence Analytics (SIA) — Institutional OM Generator."""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import openpyxl
from docx import Document
from fastapi.testclient import TestClient

SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from api import app
from om_generator import (
    AudienceMode,
    generate_om_docx,
    generate_om_supplement_xlsx,
    parse_bue_workbook,
    parse_csv_deal_to_om,
    render_om_markdown,
)

VALIDATE_EXCEL_SCRIPT = Path(
    r"C:\Users\luchs\.gemini\config\skills\sia-investment-analysis\scripts\validate_excel.py"
)

REAL_TENANT_NAMES = [
    "Keith Kobs",
    "Shelly Haase",
    "Shelia & Chris Murphy",
    "Bernice Rowlett",
    "John Smith",
    "John Guthau",
    "Joey Ronk",
    "Sherry & Joe Brown",
    "Shawn Dofner",
    "Jerry Jackson",
    "Kris Earlywine",
]


def _extract_docx_all_text(docx_path: Path) -> str:
    doc = Document(docx_path)
    parts = [p.text for p in doc.paragraphs]
    for tbl in doc.tables:
        for row in tbl.rows:
            for cell in row.cells:
                parts.append(cell.text)
    return "\n".join(parts)


def test_parse_bue_workbook_and_yr10_payoff_reconciliation():
    model = parse_bue_workbook()
    assert model.total_units == 123
    assert model.total_gross_sf == 25268.0
    assert model.asking_price == 1_000_000.0
    assert model.target_price == 825_000.0
    assert model.loan_amount == 618_750.0
    assert model.sponsor_equity == 241_250.0
    assert len(model.facilities) == 4
    assert len(model.delinquencies) == 14
    assert model.delinquency_total_usd == 8470.0

    # Year 10 loan-payoff sign reconciliation
    audit = model.yr10_audit
    assert audit.detected_bug is True
    assert audit.loan_payoff_magnitude == 483101.97
    assert audit.raw_yr10_levered_cf == 2434649.4
    assert audit.reconciled_yr10_levered_cf == 1468445.45
    assert audit.raw_equity_multiple == 12.72
    assert audit.reconciled_equity_multiple == 8.72
    assert audit.raw_irr_pct == 36.8
    assert audit.reconciled_irr_pct == 32.62


def test_tenant_pii_redaction_and_katex_dollar_escaping_in_markdown():
    model = parse_bue_workbook()

    for mode in (
        AudienceMode.LP_CAPITAL_RAISE,
        AudienceMode.SELL_SIDE_LISTING,
        AudienceMode.LENDER_DEBT_MEMO,
    ):
        md = render_om_markdown(model, audience_mode=mode, redact_tenant_pii=True, reconcile_yr10_payoff=True)
        assert "Tenant 01 [4-Unit Concentration]" in md
        assert "578A" in md
        assert "8,470" in md
        for name in REAL_TENANT_NAMES:
            assert name not in md, f"Tenant PII leaked in {mode.value}: {name}"

        # KaTeX prose check: 0 unescaped '$' outside backticks
        no_fence = re.sub(r"```.*?```", "", md, flags=re.S)
        no_inline = re.sub(r"`[^`]*`", "", no_fence)
        unescaped = [line for line in no_inline.splitlines() if re.search(r"(?<!\\)\$", line)]
        assert unescaped == [], f"Unescaped '$' in markdown prose ({mode.value}): {unescaped}"

    # Sell-side mode hides buyer walk-away/target allocation
    sell_md = render_om_markdown(model, audience_mode=AudienceMode.SELL_SIDE_LISTING)
    assert "Contact Broker" in sell_md
    assert "1,000,000" in sell_md

    # Blind teaser hides entity name and street addresses
    blind_md = render_om_markdown(model, blind_teaser=True)
    assert "1206 W Superior" not in blind_md
    assert "Bue, LLC" not in blind_md


def test_om_docx_charts_and_redaction(tmp_path: Path):
    model = parse_bue_workbook()
    out_docx = tmp_path / "BUE_Test_OM.docx"
    generate_om_docx(model, out_docx, audience_mode=AudienceMode.LP_CAPITAL_RAISE, redact_tenant_pii=True)
    assert out_docx.exists()

    doc = Document(out_docx)
    assert len(doc.inline_shapes) == 3, "Expected 3 embedded 300-DPI matplotlib charts"

    full_text = _extract_docx_all_text(out_docx)
    assert "SELECT INTELLIGENCE ANALYTICS (SIA)" in full_text
    assert "Tenant 01 [4-Unit Concentration]" in full_text
    for name in REAL_TENANT_NAMES:
        assert name not in full_text, f"Tenant PII leaked in DOCX: {name}"


def test_om_supplement_xlsx_passes_validate_excel(tmp_path: Path):
    model = parse_bue_workbook()
    out_xlsx = tmp_path / "BUE_Test_Supplement.xlsx"
    generate_om_supplement_xlsx(model, out_xlsx, redact_tenant_pii=True, reconcile_yr10_payoff=True)
    assert out_xlsx.exists()

    # Check redaction & negative payoff formula in Excel (Excel FV(+pv, -pmt) = -483,101.97)
    wb = openpyxl.load_workbook(out_xlsx, data_only=False)
    ws4 = wb["4_10Yr_DCF_Reconciled"]
    assert str(ws4["L10"].value).startswith("=FV(")
    ws5 = wb["5_Delinquency_Redacted"]
    sheet5_vals = " ".join(str(ws5.cell(r, 5).value or "") for r in range(4, 18))
    assert "Tenant 01 [4-Unit Concentration]" in sheet5_vals
    for name in REAL_TENANT_NAMES:
        assert name not in sheet5_vals

    res = subprocess.run(
        [sys.executable, str(VALIDATE_EXCEL_SCRIPT), str(out_xlsx)],
        capture_output=True,
        text=True,
    )
    assert res.returncode == 0, f"validate_excel.py failed:\n{res.stdout}\n{res.stderr}"
    assert "RESULT: PASS" in res.stdout


def test_csv_intake_and_generate_om_endpoint():
    csv_text = (
        "Unit_Type,Units,SF,In_Place_Rent,Standard_Rent\n"
        "10x20 Drive-Up,30,200,85,100\n"
        "10x24 Drive-Up,20,240,95,115\n"
    )
    csv_model = parse_csv_deal_to_om(csv_text, deal_name="Custom CSV Storage")
    assert csv_model.total_units == 50
    assert csv_model.deal_title == "Custom CSV Storage"

    client = TestClient(app)
    r_json = client.post("/generate-om", json={"audience_mode": "lender_debt_memo", "output_format": "json"})
    assert r_json.status_code == 200
    payload = r_json.json()
    assert payload["redact_tenant_pii"] is True
    assert payload["deal"]["yr10_audit"]["reconciled_yr10_levered_cf"] == 1468445.45
    # Verify PII redacted in JSON delinquencies too
    for d in payload["deal"]["delinquencies"]:
        for name in REAL_TENANT_NAMES:
            assert name not in d["tenant_raw"]

    r_md = client.post("/generate-om", json={"audience_mode": "lp_capital_raise", "output_format": "md"})
    assert r_md.status_code == 200
    assert "1,468,445" in r_md.text

    r_docx = client.post("/generate-om", json={"audience_mode": "sell_side_listing", "output_format": "docx"})
    assert r_docx.status_code == 200
    assert len(r_docx.content) > 10_000

    r_xlsx = client.post("/generate-om", json={"audience_mode": "lp_capital_raise", "output_format": "xlsx"})
    assert r_xlsx.status_code == 200
    assert len(r_xlsx.content) > 5_000
