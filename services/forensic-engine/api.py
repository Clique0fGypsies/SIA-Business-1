"""
FastAPI HTTP Service for Select Intelligence Analytics (SIA) — Forensic Screener.

Endpoints:
  - GET  /health         : Service liveness & branding metadata
  - GET  /benchmarks     : Anonymized multi-tenant SIA Corpus Benchmarks (public_benchmark)
  - GET  /sample-screen  : Full F21 + Valuation + Tacticals run on built-in sample deal
  - POST /screen         : Run F21 Forensic Audit + DSCR/Valuation + Human Tacticals
  - POST /what-if        : 4-Slider instant What-If recalculation
  - POST /export-xlsx    : Generate & download validated 7-tab live-formula .xlsx workbook
  - POST /generate-om    : Generate SIA Institutional Offering Memorandum (JSON, MD, DOCX, XLSX)
"""

from __future__ import annotations

import re
import tempfile
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

from __init__ import BRAND_NAME, NON_ADVISORY_DISCLAIMER, PRODUCT_NAME, PRODUCT_TAGLINE, __version__
from excel_generator import generate_underwriting_workbook
from f21_audit import F21AuditResult, load_corpus_benchmarks, run_f21_forensic_audit
from intake import DealIntake, build_sample_deal_intake
from om_generator import (
    AudienceMode,
    OmDealModel,
    generate_om_docx,
    generate_om_supplement_xlsx,
    parse_bue_workbook,
    parse_csv_deal_to_om,
    render_om_markdown,
)
from tacticals import HumanTacticalsPack, generate_tacticals
from valuation_dscr import ValuationResult, WhatIfResult, recalculate_what_if, run_valuation_and_dscr

app = FastAPI(
    title=f"{BRAND_NAME} — {PRODUCT_NAME}",
    description=PRODUCT_TAGLINE,
    version=__version__,
)


class ScreenRequest(BaseModel):
    intake: DealIntake
    ltv_pct: float = Field(70.0, ge=20.0, le=85.0)
    spread_bps: float = Field(240.0, ge=50.0, le=600.0)
    amort_years: int = Field(25, ge=10, le=40)
    allow_live_rates: bool = False


class ScreenResponse(BaseModel):
    brand: str = BRAND_NAME
    product: str = PRODUCT_NAME
    tagline: str = PRODUCT_TAGLINE
    is_sample_data: bool
    audit: F21AuditResult
    valuation: ValuationResult
    tacticals: HumanTacticalsPack
    disclaimer: str = NON_ADVISORY_DISCLAIMER


class WhatIfRequest(BaseModel):
    base_noi: float = Field(..., gt=0)
    offer_price: float = Field(..., gt=0)
    interest_rate_pct: float = Field(..., ge=1.0, le=18.0)
    exit_cap_pct: float = Field(..., ge=3.0, le=15.0)
    vacancy_expense_haircut_pct: float = Field(0.0, ge=-20.0, le=50.0)
    ltv_pct: float = Field(70.0, ge=20.0, le=85.0)
    amort_years: int = Field(25, ge=10, le=40)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "brand": BRAND_NAME,
        "product": PRODUCT_NAME,
        "tagline": PRODUCT_TAGLINE,
        "version": __version__,
    }


@app.get("/benchmarks")
def get_benchmarks() -> dict:
    return load_corpus_benchmarks()


@app.post("/screen", response_model=ScreenResponse)
def screen_deal(req: ScreenRequest) -> ScreenResponse:
    benchmarks = load_corpus_benchmarks()
    audit = run_f21_forensic_audit(req.intake, benchmarks=benchmarks)
    val = run_valuation_and_dscr(
        req.intake,
        audit,
        ltv_pct=req.ltv_pct,
        spread_bps=req.spread_bps,
        amort_years=req.amort_years,
        allow_network=req.allow_live_rates,
    )
    tacticals = generate_tacticals(req.intake, audit, val)
    return ScreenResponse(
        is_sample_data=req.intake.is_sample_data,
        audit=audit,
        valuation=val,
        tacticals=tacticals,
    )


@app.get("/sample-screen", response_model=ScreenResponse)
def sample_screen() -> ScreenResponse:
    sample = build_sample_deal_intake()
    return screen_deal(ScreenRequest(intake=sample, allow_live_rates=False))


@app.post("/what-if", response_model=WhatIfResult)
def what_if(req: WhatIfRequest) -> WhatIfResult:
    return recalculate_what_if(
        base_noi=req.base_noi,
        offer_price=req.offer_price,
        interest_rate_pct=req.interest_rate_pct,
        exit_cap_pct=req.exit_cap_pct,
        vacancy_expense_haircut_pct=req.vacancy_expense_haircut_pct,
        ltv_pct=req.ltv_pct,
        amort_years=req.amort_years,
    )


@app.post("/export-xlsx")
def export_xlsx(req: ScreenRequest) -> FileResponse:
    benchmarks = load_corpus_benchmarks()
    audit = run_f21_forensic_audit(req.intake, benchmarks=benchmarks)
    val = run_valuation_and_dscr(
        req.intake,
        audit,
        ltv_pct=req.ltv_pct,
        spread_bps=req.spread_bps,
        amort_years=req.amort_years,
        allow_network=req.allow_live_rates,
    )
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", req.intake.property_profile.deal_name).strip("_") or "SIA_Deal"
    tmp_dir = Path(tempfile.mkdtemp(prefix="sia_xlsx_"))
    out_path = tmp_dir / f"{slug}_SIA_Underwriting_Model.xlsx"
    generate_underwriting_workbook(req.intake, audit, val, out_path, benchmarks=benchmarks)
    return FileResponse(
        path=str(out_path),
        filename=out_path.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


class GenerateOmRequest(BaseModel):
    audience_mode: AudienceMode = AudienceMode.LP_CAPITAL_RAISE
    redact_tenant_pii: bool = True
    reconcile_yr10_payoff: bool = True
    blind_teaser: bool = False
    output_format: Literal["json", "md", "docx", "xlsx"] = "json"
    csv_text: Optional[str] = None
    deal_name: str = "BUE, LLC 4-Property Self-Storage Portfolio"


@app.post("/generate-om", response_model=None)
def generate_om(req: GenerateOmRequest):
    """Generate an Institutional Offering Memorandum from the staged 7-tab workbook or SIA CSV."""
    model: OmDealModel = (
        parse_csv_deal_to_om(req.csv_text, deal_name=req.deal_name)
        if req.csv_text
        else parse_bue_workbook()
    )
    if req.output_format == "md":
        md = render_om_markdown(
            model,
            audience_mode=req.audience_mode,
            redact_tenant_pii=req.redact_tenant_pii,
            reconcile_yr10_payoff=req.reconcile_yr10_payoff,
            blind_teaser=req.blind_teaser,
        )
        return PlainTextResponse(md, media_type="text/markdown")

    if req.output_format == "docx":
        tmp_dir = Path(tempfile.mkdtemp(prefix="sia_om_docx_"))
        out_docx = tmp_dir / "SIA_Offering_Memorandum.docx"
        generate_om_docx(
            model,
            out_docx,
            audience_mode=req.audience_mode,
            redact_tenant_pii=req.redact_tenant_pii,
            reconcile_yr10_payoff=req.reconcile_yr10_payoff,
            blind_teaser=req.blind_teaser,
        )
        return FileResponse(
            path=str(out_docx),
            filename=out_docx.name,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )

    if req.output_format == "xlsx":
        tmp_dir = Path(tempfile.mkdtemp(prefix="sia_om_xlsx_"))
        out_xlsx = tmp_dir / "SIA_OM_Financial_Supplement.xlsx"
        generate_om_supplement_xlsx(
            model,
            out_xlsx,
            redact_tenant_pii=req.redact_tenant_pii,
            reconcile_yr10_payoff=req.reconcile_yr10_payoff,
        )
        return FileResponse(
            path=str(out_xlsx),
            filename=out_xlsx.name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    # Default JSON response (respects redaction & reconciliation toggles!)
    safe_delinq = [
        d.model_copy(update={"tenant_raw": d.tenant_display if req.redact_tenant_pii else d.tenant_raw})
        for d in model.delinquencies
    ]
    safe_model = model.model_copy(update={"delinquencies": safe_delinq})
    return JSONResponse(
        content={
            "brand": BRAND_NAME,
            "audience_mode": req.audience_mode.value,
            "redact_tenant_pii": req.redact_tenant_pii,
            "reconcile_yr10_payoff": req.reconcile_yr10_payoff,
            "blind_teaser": req.blind_teaser,
            "deal": safe_model.model_dump(),
            "markdown_preview": render_om_markdown(
                model,
                audience_mode=req.audience_mode,
                redact_tenant_pii=req.redact_tenant_pii,
                reconcile_yr10_payoff=req.reconcile_yr10_payoff,
                blind_teaser=req.blind_teaser,
            ),
            "disclaimer": NON_ADVISORY_DISCLAIMER,
        }
    )
