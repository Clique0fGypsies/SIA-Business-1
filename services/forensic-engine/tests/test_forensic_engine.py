"""Comprehensive test suite for Select Intelligence Analytics (SIA) — Forensic Screener."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from api import app
from excel_generator import generate_underwriting_workbook
from f21_audit import (
    SEED_PATH,
    compute_post_sale_property_tax,
    load_corpus_benchmarks,
    run_f21_forensic_audit,
)
from intake import build_sample_deal_intake, parse_csv_rent_roll, validate_intake_citations
from tacticals import generate_tacticals
from valuation_dscr import (
    annual_debt_service,
    compute_irr,
    recalculate_what_if,
    run_valuation_and_dscr,
)

VALIDATE_EXCEL_SCRIPT = Path(
    r"C:\Users\luchs\.gemini\config\skills\sia-investment-analysis\scripts\validate_excel.py"
)


def test_benchmark_seed_privacy_and_schema():
    """Verify anonymized multi-tenant seed JSON has public_benchmark visibility and 0 PII."""
    assert SEED_PATH.exists(), f"Missing benchmark seed: {SEED_PATH}"
    data = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    assert data["visibility"] == "public_benchmark"
    assert data["brand"] == "Select Intelligence Analytics (SIA)"
    assert data["corpus_summary"]["total_cataloged_properties"] >= 500
    assert len(data["submarket_benchmarks"]) >= 5
    assert len(data["anonymized_comps"]) >= 5
    # Ensure no commission / tax-return / client-name leakage keys exist
    raw_lower = json.dumps(data).lower()
    for forbidden in ("capital accounting services", "linked_clients", "commission_pct", "social security"):
        assert forbidden not in raw_lower


def test_intake_citation_validation_and_csv_parser():
    sample = build_sample_deal_intake()
    assert sample.is_sample_data is True
    assert validate_intake_citations(sample) == []

    csv_text = (
        "Unit,Type,SF,Status,Rent,Market_Rent,Delinquent\n"
        "101,2BR/1BA,750,Occupied,$850,$975,$0\n"
        "102,2BR/1BA,750,Vacant,$0,$975,$0\n"
        "103,2BR/1BA,750,Occupied,$825,$975,$1650\n"
    )
    rows = parse_csv_rent_roll(csv_text, source_file="Test_RR.csv")
    assert len(rows) == 3
    assert rows[0].occupied is True and rows[0].in_place_monthly_rent == 850.0
    assert rows[1].occupied is False
    assert rows[2].delinquent_balance == 1650.0
    assert rows[0].citation == "[Test_RR.csv, Row 2]"


def test_post_sale_property_tax_ne_and_ia_rollback():
    benchmarks = load_corpus_benchmarks()
    ne_tax = compute_post_sale_property_tax(
        3_000_000.0, benchmarks["county_tax_reassessment_profiles"]["Douglas_NE"], parcel_count=1
    )
    # 3M * 0.92 * 1.00 * 0.0225 = 62,100
    assert ne_tax == pytest.approx(62100.0, rel=1e-4)

    ia_1parcel = compute_post_sale_property_tax(
        825_000.0, benchmarks["county_tax_reassessment_profiles"]["Pottawattamie_IA"], parcel_count=1
    )
    ia_4parcels = compute_post_sale_property_tax(
        825_000.0, benchmarks["county_tax_reassessment_profiles"]["Pottawattamie_IA"], parcel_count=4
    )
    # 4 non-contiguous Iowa parcels unlock 4x $150k Tier-1 rollback exemptions -> much lower tax
    assert ia_4parcels < ia_1parcel


def test_f21_audit_normalization_and_scorecard():
    sample = build_sample_deal_intake()
    audit = run_f21_forensic_audit(sample)

    assert 0 <= audit.f21_total_score <= 100
    assert len(audit.f21_pillars) == 5
    assert sum(p.score for p in audit.f21_pillars) == audit.f21_total_score
    # Broker omitted mgmt, CapEx, tax reassessment, and flood insurance -> verified NOI < broker PF
    assert audit.sia_verified_base_noi < audit.broker_pro_forma_noi
    assert audit.normalized_property_tax > sample.financials.reported_property_tax.value
    assert audit.normalized_management_fee > 0
    assert audit.normalized_capex_reserve > 0
    assert len(audit.mandatory_dd_gates) >= 3
    assert any("UNVERIFIED - MANDATORY DD GATE" in g for g in audit.mandatory_dd_gates)


def test_valuation_dscr_and_price_guidance():
    sample = build_sample_deal_intake()
    audit = run_f21_forensic_audit(sample)
    val = run_valuation_and_dscr(sample, audit, allow_network=False)

    pg = val.price_guidance
    assert pg.opening_anchor_bid <= pg.target_settlement <= pg.walk_away_ceiling
    # At SIA Target Settlement, Base DSCR must clear 1.25x and Bear DSCR >= 1.15x
    assert val.target_price_base_dscr >= 1.25
    assert val.target_price_bear_dscr >= 1.15
    assert len(val.tri_case) == 3
    assert sum(s.probability_weight for s in val.tri_case) == pytest.approx(1.0)
    assert val.expected_irr_pct > 0

    # Verify PMT & IRR helpers directly
    ads = annual_debt_service(1_000_000.0, 6.50, 25)
    assert 80_000 < ads < 82_000
    assert compute_irr([-100.0, 10.0, 10.0, 110.0]) == pytest.approx(0.10, abs=1e-4)

    # What-If slider recalculation
    wi = recalculate_what_if(
        base_noi=audit.sia_verified_base_noi,
        offer_price=pg.target_settlement,
        interest_rate_pct=val.interest_rate_pct,
        exit_cap_pct=8.0,
        vacancy_expense_haircut_pct=5.0,
    )
    assert wi.adjusted_year1_noi == pytest.approx(audit.sia_verified_base_noi * 0.95, rel=1e-3)
    assert wi.dscr > 0


def test_human_tacticals_protect_walk_away_ceiling():
    sample = build_sample_deal_intake()
    audit = run_f21_forensic_audit(sample)
    val = run_valuation_and_dscr(sample, audit, allow_network=False)
    pack = generate_tacticals(sample, audit, val)

    assert len(pack.kill_switch_questions) == 5
    assert len(pack.loi_economic_summary) >= 5
    assert "Select Intelligence Analytics" in pack.loi_markdown_table
    # Broker email must cite OM/T12 brackets and MUST NOT leak Target or Walk-Away price
    assert "[" in pack.broker_reply_email and "]" in pack.broker_reply_email
    if val.price_guidance.walk_away_ceiling != val.price_guidance.opening_anchor_bid:
        assert f"${val.price_guidance.walk_away_ceiling:,.0f}" not in pack.broker_reply_email


def test_excel_generator_passes_validate_excel_script(tmp_path: Path):
    sample = build_sample_deal_intake()
    audit = run_f21_forensic_audit(sample)
    val = run_valuation_and_dscr(sample, audit, allow_network=False)
    out_xlsx = tmp_path / "Midtown_Terrace_Sample_SIA_Underwriting_Model.xlsx"
    generate_underwriting_workbook(sample, audit, val, out_xlsx)

    assert out_xlsx.exists()
    wb = openpyxl.load_workbook(out_xlsx, data_only=False)
    assert len(wb.sheetnames) == 7

    # Run official SIA validate_excel.py gate
    res = subprocess.run(
        [sys.executable, str(VALIDATE_EXCEL_SCRIPT), str(out_xlsx)],
        capture_output=True,
        text=True,
    )
    assert res.returncode == 0, f"validate_excel.py failed:\n{res.stdout}\n{res.stderr}"
    assert "RESULT: PASS" in res.stdout


def test_fastapi_endpoints():
    client = TestClient(app)

    r_health = client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json()["brand"] == "Select Intelligence Analytics (SIA)"

    r_bench = client.get("/benchmarks")
    assert r_bench.status_code == 200
    assert r_bench.json()["visibility"] == "public_benchmark"

    r_sample = client.get("/sample-screen")
    assert r_sample.status_code == 200
    body = r_sample.json()
    assert body["is_sample_data"] is True
    assert 0 <= body["audit"]["f21_total_score"] <= 100
    assert len(body["tacticals"]["kill_switch_questions"]) == 5

    r_wi = client.post(
        "/what-if",
        json={
            "base_noi": 165000.0,
            "offer_price": 1950000.0,
            "interest_rate_pct": 6.55,
            "exit_cap_pct": 8.0,
            "vacancy_expense_haircut_pct": 4.0,
        },
    )
    assert r_wi.status_code == 200
    assert r_wi.json()["dscr"] > 0
