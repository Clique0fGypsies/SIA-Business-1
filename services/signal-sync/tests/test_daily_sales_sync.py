"""Unit tests for auto-comp enrichment, coverage matrix rendering, and CLI."""

import json

from sia_signal_sync.cli import main as cli_main
from sia_signal_sync.daily_sales_sync import (
    auto_enrich_comps_from_sales,
    render_coverage_matrix_md,
    upsert_supabase_rows,
)
from sia_signal_sync.models import DailySaleRecord


def test_auto_enrich_comps_filters_residential_and_non_arms_length():
    sales = [
        DailySaleRecord(
            county_fips="31109",
            state_code="NE",
            source_system="lancaster_ne_sales",
            source_record_id="1",
            dedupe_key="k1",
            situs_address="501 W A ST, LINCOLN, NE",
            sale_price=1_200_000.0,
            property_class="Com",
            is_arms_length=True,
        ),
        DailySaleRecord(
            county_fips="19155",
            state_code="IA",
            source_system="pottawattamie_ia_sales",
            source_record_id="2",
            dedupe_key="k2",
            situs_address="2011 AVENUE D, COUNCIL BLUFFS, IA",
            sale_price=220_000.0,
            property_class="RESIDENTIAL",
            is_arms_length=True,
        ),
        DailySaleRecord(
            county_fips="31109",
            state_code="NE",
            source_system="lancaster_ne_sales",
            source_record_id="3",
            dedupe_key="k3",
            situs_address="900 O ST, LINCOLN, NE",
            sale_price=500_000.0,
            property_class="Com",
            is_arms_length=False,
        ),
    ]
    comps = auto_enrich_comps_from_sales(sales)
    assert len(comps) == 1
    assert comps[0].address == "501 W A ST, LINCOLN, NE"
    assert comps[0].visibility == "public_benchmark"
    assert comps[0].f21_epistemic_tag == "VERIFIED"


def test_supabase_upsert_dry_run_without_credentials(monkeypatch):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    res = upsert_supabase_rows("sia_daily_sales", [{"dedupe_key": "abc"}])
    assert res["status"] == "skipped_dry_run"


def test_cli_score_command(capsys):
    rc = cli_main(
        ["score", "--permit-usd", "1500000", "--assessment-yoy", "30", "--cmbs-months", "6", "--fema-sfha"]
    )
    assert rc == 0
    out = json.loads(capsys.readouterr().out)
    assert out["signal_score"] >= 85
    assert out["priority_tier"] == "PRINCIPAL_FIRST_LOOK"
    assert out["embargo_until"] is not None


def test_render_coverage_matrix_contains_all_six_counties():
    payload = {
        "generated_utc": "2026-12-06T22:00:00+00:00",
        "summary": {"sarpy_legacy_sales_latest_date": "2021-11-10"},
        "macro_benchmarks": {"status": "VERIFIED", "ust_10y_pct": 4.25, "ust_5y_pct": 4.01, "sofr_pct": 4.35, "effr_pct": 4.33},
        "fema_nfhl_spot_checks": [],
        "connector_health": [],
        "daily_sales": [],
        "signals": [],
    }
    md = render_coverage_matrix_md(payload)
    for fips in ("31109", "31055", "31153", "19155", "46099", "19153"):
        assert fips in md
    assert "Select Intelligence Analytics (SIA)" in md
