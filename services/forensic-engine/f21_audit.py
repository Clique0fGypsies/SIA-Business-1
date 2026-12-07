"""
Stage 03 Deterministic Forensic Financial Audit & F21 Truth Scorecard (0-100).

100% deterministic Python math — zero LLM arithmetic.
Normalizes seller/broker T12 financials against:
  1. Seeded SIA Corpus Benchmarks (`seed/sia_corpus_benchmarks.json`)
  2. County-specific post-sale property tax reassessment rules (NE, IA split-rate rollback, SD)
  3. FEMA Flood Zone AE insurance surcharges, market management fee, and CapEx reserves
  4. 5-pillar F21 Data Truth Scorecard (20 pts each -> 0-100) and Mandatory DD Gates.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from intake import DealIntake, EpistemicStatus, validate_intake_citations

SEED_PATH = Path(__file__).resolve().parent / "seed" / "sia_corpus_benchmarks.json"


def load_corpus_benchmarks(path: Path = SEED_PATH) -> dict[str, Any]:
    """Load the anonymized SIA corpus benchmark seed JSON."""
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


class ForensicAdjustment(BaseModel):
    line_item: str
    reported_amount: float
    normalized_amount: float
    noi_impact: float  # negative reduces NOI
    basis_points_cap_impact: float
    citation: str
    status: EpistemicStatus
    rationale: str


class F21PillarScore(BaseModel):
    pillar: str
    score: int = Field(..., ge=0, le=20)
    max_score: int = 20
    band: str
    rationale: str


class F21AuditResult(BaseModel):
    deal_name: str
    asset_class: str
    market: str
    county_tax_profile_key: str

    # Revenue & Rent Roll Reconciliation
    t12_egi: float
    rent_roll_annualized_in_place: float
    rent_roll_physical_occupancy_pct: float
    rent_roll_delinquency_total: float
    rent_roll_variance_vs_t12_pct: float

    # Expense Bridge
    reported_total_opex: float
    reported_t12_noi: float
    normalized_property_tax: float
    normalized_insurance: float
    normalized_management_fee: float
    normalized_capex_reserve: float
    normalized_total_opex: float
    normalized_opex_ratio_pct: float

    # 3 SIA Earnings Baselines vs. Broker Pro Forma
    historical_floor_noi: float
    sia_verified_base_noi: float
    audit_t12_conditional_noi: float
    broker_pro_forma_noi: float
    pro_forma_haircut_usd: float
    pro_forma_haircut_pct: float

    # Adjustments & Red Flags
    adjustments: list[ForensicAdjustment]
    f21_pillars: list[F21PillarScore]
    f21_total_score: int = Field(..., ge=0, le=100)
    f21_grade_band: str
    f21_action_guidance: str
    mandatory_dd_gates: list[str]
    citation_warnings: list[str]
    benchmark_market_cap_rate_pct: float


def _resolve_county_tax_profile(county: str, state: str, benchmarks: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    profiles = benchmarks.get("county_tax_reassessment_profiles", {})
    key = f"{county.strip().title()}_{state.strip().upper()}"
    if key in profiles:
        return key, profiles[key]
    # State-level fallback
    st_up = state.strip().upper()
    for k, v in profiles.items():
        if v.get("state") == st_up:
            return f"{k} (State Fallback)", v
    # Generic Midwest conservative fallback
    return "Midwest_Default", {
        "state": st_up,
        "county": county,
        "effective_commercial_millage_rate": 0.0220,
        "assessment_ratio": 1.00,
        "reassessment_on_sale_factor": 0.90,
        "notes": "Default Midwest commercial tax reassessment estimate; verify county millage.",
    }


def compute_post_sale_property_tax(
    purchase_price: float,
    county_profile: dict[str, Any],
    parcel_count: int = 1,
) -> float:
    """
    Deterministically compute post-sale annual property tax burden.
    Supports Iowa split-rate commercial rollback (first $150k per non-contiguous parcel at 44.53%,
    excess at 90%) and standard actual-value millage (NE 100%, SD 85%).
    """
    reassessed_value = purchase_price * float(county_profile.get("reassessment_on_sale_factor", 0.90))
    millage = float(county_profile.get("effective_commercial_millage_rate", 0.022))

    if "iowa_tier1_rollback_cap_usd" in county_profile:
        cap_per_parcel = float(county_profile["iowa_tier1_rollback_cap_usd"])
        tier1_ratio = float(county_profile["iowa_tier1_rollback_ratio"])
        tier2_ratio = float(county_profile.get("assessment_ratio", 0.90))
        total_tier1_cap = cap_per_parcel * max(1, parcel_count)
        tier1_val = min(reassessed_value, total_tier1_cap)
        tier2_val = max(0.0, reassessed_value - total_tier1_cap)
        taxable_value = tier1_val * tier1_ratio + tier2_val * tier2_ratio
    else:
        assess_ratio = float(county_profile.get("assessment_ratio", 1.0))
        taxable_value = reassessed_value * assess_ratio

    return round(taxable_value * millage, 2)


def run_f21_forensic_audit(
    intake: DealIntake,
    benchmarks: dict[str, Any] | None = None,
    underwritten_price: float | None = None,
) -> F21AuditResult:
    """Execute Stage 03 forensic P&L scrub and 5-pillar F21 Truth Scorecard."""
    if benchmarks is None:
        benchmarks = load_corpus_benchmarks()

    prop = intake.property_profile
    fin = intake.financials
    ac_key = prop.asset_class.lower()
    ac_bench = benchmarks.get("expense_and_underwriting_benchmarks", {}).get(
        ac_key,
        benchmarks["expense_and_underwriting_benchmarks"]["multifamily"],
    )
    tax_key, tax_profile = _resolve_county_tax_profile(prop.county, prop.state, benchmarks)

    # 1. Revenue & Rent Roll Reconciliation
    t12_egi = round(
        fin.gross_potential_rent.value - abs(fin.vacancy_and_concessions.value) + fin.other_income.value,
        2,
    )
    if intake.rent_roll:
        occ_units = sum(1 for u in intake.rent_roll if u.occupied)
        rr_occ_pct = round((occ_units / len(intake.rent_roll)) * 100.0, 2)
        rr_annual = round(sum(u.in_place_monthly_rent for u in intake.rent_roll if u.occupied) * 12.0, 2)
        rr_delinq = round(sum(max(0.0, u.delinquent_balance) for u in intake.rent_roll), 2)
    else:
        rr_occ_pct = round(
            (1.0 - abs(fin.vacancy_and_concessions.value) / max(1.0, fin.gross_potential_rent.value)) * 100.0,
            2,
        )
        rr_annual = round(fin.gross_potential_rent.value - abs(fin.vacancy_and_concessions.value), 2)
        rr_delinq = 0.0

    # Compare annualized rent roll + other income vs T12 EGI
    rr_plus_other = rr_annual + fin.other_income.value
    rr_var_pct = round(((rr_plus_other - t12_egi) / max(1.0, t12_egi)) * 100.0, 2)

    # 2. Reported T12 Expenses & NOI
    reported_total_opex = round(
        fin.reported_property_tax.value
        + fin.reported_insurance.value
        + fin.reported_management_fee.value
        + fin.reported_repairs_maintenance.value
        + fin.reported_utilities.value
        + fin.reported_payroll_admin.value
        + fin.reported_capex_reserve.value,
        2,
    )
    reported_t12_noi = round(t12_egi - reported_total_opex, 2)

    # 3. Deterministic Expense Normalizations
    price_basis = underwritten_price if underwritten_price is not None else prop.asking_price.value
    est_post_sale_tax = compute_post_sale_property_tax(
        purchase_price=price_basis,
        county_profile=tax_profile,
        parcel_count=prop.parcel_count,
    )
    normalized_tax = max(fin.reported_property_tax.value, est_post_sale_tax)

    # Insurance normalization (per-unit for residential/senior, per-SF for commercial)
    is_flood_ae = prop.fema_flood_zone.strip().upper() in ("AE", "A", "AO", "VE", "V")
    if "insurance_per_unit_annual_usd" in ac_bench:
        base_ins = ac_bench["insurance_per_unit_annual_usd"] * prop.units
        flood_add = (
            ac_bench.get("insurance_flood_zone_ae_surcharge_per_unit_usd", 150.0) * prop.units
            if is_flood_ae
            else 0.0
        )
    else:
        base_ins = ac_bench.get("insurance_per_sf_annual_usd", 0.50) * prop.gross_sf
        flood_add = (
            ac_bench.get("insurance_flood_zone_ae_surcharge_per_sf_usd", 0.15) * prop.gross_sf
            if is_flood_ae
            else 0.0
        )
    normalized_insurance = round(max(fin.reported_insurance.value, base_ins + flood_add), 2)

    # Management fee normalization
    if ac_key == "multifamily" and prop.units <= 40:
        mgmt_rate = float(ac_bench.get("small_mf_management_fee_pct_egi", 0.08))
    else:
        mgmt_rate = float(ac_bench.get("management_fee_pct_egi", 0.05))
    normalized_mgmt = round(max(fin.reported_management_fee.value, t12_egi * mgmt_rate), 2)

    # CapEx replacement reserve normalization
    if "capex_reserve_per_unit_annual_usd" in ac_bench:
        min_capex = ac_bench["capex_reserve_per_unit_annual_usd"] * prop.units
    else:
        min_capex = ac_bench.get("capex_reserve_per_sf_annual_usd", 0.25) * prop.gross_sf
    normalized_capex = round(max(fin.reported_capex_reserve.value, min_capex), 2)

    normalized_total_opex = round(
        normalized_tax
        + normalized_insurance
        + normalized_mgmt
        + fin.reported_repairs_maintenance.value
        + fin.reported_utilities.value
        + fin.reported_payroll_admin.value
        + normalized_capex,
        2,
    )
    normalized_opex_ratio_pct = round((normalized_total_opex / max(1.0, t12_egi)) * 100.0, 2)

    # 4. Three SIA Earnings Baselines
    # Verified EGI uses the lower of T12 EGI or Rent Roll + Other (never credit uncollected rent)
    verified_egi = round(min(t12_egi, rr_plus_other) - (rr_delinq * 0.5), 2)
    sia_verified_base_noi = round(verified_egi - normalized_total_opex, 2)
    audit_t12_conditional_noi = round(t12_egi - normalized_total_opex, 2)
    if fin.historical_prior_year_noi is not None:
        # Burden prior year historical NOI with omitted mgmt/CapEx if needed
        hist_haircut = (normalized_mgmt - fin.reported_management_fee.value) + (
            normalized_capex - fin.reported_capex_reserve.value
        )
        historical_floor_noi = round(min(sia_verified_base_noi, fin.historical_prior_year_noi.value - hist_haircut * 0.5), 2)
    else:
        historical_floor_noi = round(sia_verified_base_noi * 0.90, 2)

    pro_forma_noi = fin.broker_pro_forma_noi.value
    pro_forma_haircut_usd = round(sia_verified_base_noi - pro_forma_noi, 2)
    pro_forma_haircut_pct = round((pro_forma_haircut_usd / max(1.0, pro_forma_noi)) * 100.0, 2)

    # Build itemized Forensic Adjustments
    ask = max(1.0, prop.asking_price.value)
    adjustments: list[ForensicAdjustment] = []

    def _add_adj(item: str, rep: float, norm_val: float, cit: str, status: EpistemicStatus, rat: str) -> None:
        impact = round(rep - norm_val, 2)  # negative when normalized expense > reported
        bps = round((impact / ask) * 10000.0, 1)
        adjustments.append(
            ForensicAdjustment(
                line_item=item,
                reported_amount=round(rep, 2),
                normalized_amount=round(norm_val, 2),
                noi_impact=impact,
                basis_points_cap_impact=bps,
                citation=cit,
                status=status,
                rationale=rat,
            )
        )

    _add_adj(
        "Property Tax Reassessment Shock",
        fin.reported_property_tax.value,
        normalized_tax,
        f"{fin.reported_property_tax.citation} vs. [County Profile: {tax_key}]",
        EpistemicStatus.DD_GATE if not fin.has_public_tax_bill_verified else EpistemicStatus.VERIFIED,
        f"Reassessed at {tax_profile.get('reassessment_on_sale_factor', 0.90)*100:.0f}% of price x "
        f"{tax_profile.get('effective_commercial_millage_rate', 0.022)*100:.2f}% effective levy ({tax_key}).",
    )
    _add_adj(
        "Insurance & Flood Normalization",
        fin.reported_insurance.value,
        normalized_insurance,
        f"{fin.reported_insurance.citation} vs. [SIA Shelf Benchmark: {ac_key}]",
        EpistemicStatus.DD_GATE if is_flood_ae else EpistemicStatus.VERIFIED,
        f"Benchmarked to SIA corpus floor + FEMA Zone {prop.fema_flood_zone} flood endorsement."
        if is_flood_ae
        else "Benchmarked to SIA Midwest corpus insurance floor.",
    )
    _add_adj(
        f"Third-Party Management Fee ({mgmt_rate*100:.0f}% EGI)",
        fin.reported_management_fee.value,
        normalized_mgmt,
        fin.reported_management_fee.citation,
        EpistemicStatus.VERIFIED,
        "Institutional underwriting requires market third-party management fee even if seller self-manages.",
    )
    _add_adj(
        "Replacement CapEx Reserve",
        fin.reported_capex_reserve.value,
        normalized_capex,
        fin.reported_capex_reserve.citation,
        EpistemicStatus.VERIFIED,
        "Normalized annual structural/roof/MEP reserve per SIA asset-class benchmark.",
    )
    if rr_delinq > 0:
        adjustments.append(
            ForensicAdjustment(
                line_item="Delinquency / Collection Leakage Haircut (50%)",
                reported_amount=0.0,
                normalized_amount=round(rr_delinq * 0.5, 2),
                noi_impact=round(-rr_delinq * 0.5, 2),
                basis_points_cap_impact=round((-rr_delinq * 0.5 / ask) * 10000.0, 1),
                citation="[RentRoll Delinquency Ledger]",
                status=EpistemicStatus.DD_GATE,
                rationale=f"${rr_delinq:,.0f} past-due tenant balances flagged on rent roll; 50% collection haircut applied.",
            )
        )

    # 5. Deterministic 5-Pillar F21 Data Truth Scorecard (20 pts each = 100)
    # Pillar 1: Financial Granularity & Proof
    p1 = 6
    if fin.has_monthly_t12_pl:
        p1 += 7
    if fin.has_prior_2yr_tax_returns_or_audited_fs:
        p1 += 7
    elif fin.historical_prior_year_noi is not None:
        p1 += 3

    # Pillar 2: Revenue / Unit / Contract Proof
    p2 = 18
    if not fin.has_unit_level_rent_roll or not intake.rent_roll:
        p2 -= 10
    if fin.rent_roll_is_stale_carried_forward:
        p2 -= 8
    if abs(rr_var_pct) > 3.0:
        p2 -= 4
    if fin.unverified_pro_forma_rent_jump_pct > 10.0:
        p2 -= 4
    p2 = max(0, min(20, p2))

    # Pillar 3: Expense & CapEx Completeness
    p3 = 20
    if fin.reported_management_fee.value <= 0:
        p3 -= 5
    if fin.reported_capex_reserve.value <= 0:
        p3 -= 5
    if normalized_tax > fin.reported_property_tax.value * 1.15:
        p3 -= 5
    if normalized_insurance > fin.reported_insurance.value * 1.15:
        p3 -= 4
    p3 = max(0, min(20, p3))

    # Pillar 4: Public-Record Corroboration
    p4 = 8
    if fin.has_public_tax_bill_verified:
        p4 += 6
    if fin.has_public_fema_verified:
        p4 += 6

    # Pillar 5: Representation Consistency
    p5 = 20 - (fin.internal_om_contradictions_count * 4)
    if abs(pro_forma_haircut_pct) > 20.0:
        p5 -= 4
    p5 = max(0, min(20, p5))

    def _pband(sc: int) -> str:
        if sc >= 16:
            return "Strong"
        if sc >= 9:
            return "Partial / Conditional"
        return "Weak / Red Flag"

    pillars = [
        F21PillarScore(
            pillar="1. Financial Granularity & Proof",
            score=p1,
            band=_pband(p1),
            rationale="Monthly T12 & tax returns/audited FS check.",
        ),
        F21PillarScore(
            pillar="2. Revenue / Unit / Contract Proof",
            score=p2,
            band=_pband(p2),
            rationale=f"Unit rent roll tie-out ({rr_var_pct:+.1f}% vs T12); pro forma rent jump {fin.unverified_pro_forma_rent_jump_pct:.1f}%.",
        ),
        F21PillarScore(
            pillar="3. Expense & CapEx Completeness",
            score=p3,
            band=_pband(p3),
            rationale="Audits omitted management fee, CapEx reserves, tax reassessment, and insurance gaps.",
        ),
        F21PillarScore(
            pillar="4. Public-Record Corroboration",
            score=p4,
            band=_pband(p4),
            rationale="County assessor tax bill verification & FEMA NFHL flood-zone confirmation.",
        ),
        F21PillarScore(
            pillar="5. Representation Consistency",
            score=p5,
            band=_pband(p5),
            rationale=f"{fin.internal_om_contradictions_count} internal OM contradictions; {pro_forma_haircut_pct:.1f}% NOI haircut vs broker Pro Forma.",
        ),
    ]
    total_score = sum(p.score for p in pillars)

    if total_score >= 80:
        grade_band = "VERIFIED"
        action = "Standard market due diligence and customary closing conditions."
    elif total_score >= 55:
        grade_band = "CONDITIONAL"
        action = "Do not pay on Pro Forma. Anchor bid to SIA Verified Base; require mandatory forensic DD gates."
    else:
        grade_band = "HIGH RISK / REJECT AS PRESENTED"
        action = "Severe omissions or Pro Forma inflation. Re-trade steeply on audited floor or walk away."

    # Mandatory DD Gates (Zero Silent Gaps rule)
    dd_gates: list[str] = []
    if not fin.has_prior_2yr_tax_returns_or_audited_fs:
        dd_gates.append("UNVERIFIED - MANDATORY DD GATE: Obtain 24-36 months of trailing Schedule E / corporate tax returns and bank statements.")
    if not fin.has_public_tax_bill_verified:
        dd_gates.append(f"UNVERIFIED - MANDATORY DD GATE: Pull last 3 years of {prop.county} County ({prop.state}) tax bills and confirm reassessment-on-sale levy.")
    if is_flood_ae:
        dd_gates.append(f"UNVERIFIED - MANDATORY DD GATE: Asset sits in FEMA Flood Zone {prop.fema_flood_zone}; obtain binding NFIP / private flood insurance quote and Elevation Certificate.")
    if fin.reported_management_fee.value <= 0:
        dd_gates.append("UNVERIFIED - MANDATORY DD GATE: Seller self-manages ($0 fee on T12); secure third-party property management proposal.")
    if rr_delinq > 0:
        dd_gates.append(f"UNVERIFIED - MANDATORY DD GATE: Audit ${rr_delinq:,.0f} in past-due tenant balances and obtain updated aged delinquency ledger.")

    return F21AuditResult(
        deal_name=prop.deal_name,
        asset_class=prop.asset_class,
        market=f"{prop.city}, {prop.state}",
        county_tax_profile_key=tax_key,
        t12_egi=t12_egi,
        rent_roll_annualized_in_place=rr_annual,
        rent_roll_physical_occupancy_pct=rr_occ_pct,
        rent_roll_delinquency_total=rr_delinq,
        rent_roll_variance_vs_t12_pct=rr_var_pct,
        reported_total_opex=reported_total_opex,
        reported_t12_noi=reported_t12_noi,
        normalized_property_tax=normalized_tax,
        normalized_insurance=normalized_insurance,
        normalized_management_fee=normalized_mgmt,
        normalized_capex_reserve=normalized_capex,
        normalized_total_opex=normalized_total_opex,
        normalized_opex_ratio_pct=normalized_opex_ratio_pct,
        historical_floor_noi=historical_floor_noi,
        sia_verified_base_noi=sia_verified_base_noi,
        audit_t12_conditional_noi=audit_t12_conditional_noi,
        broker_pro_forma_noi=pro_forma_noi,
        pro_forma_haircut_usd=pro_forma_haircut_usd,
        pro_forma_haircut_pct=pro_forma_haircut_pct,
        adjustments=adjustments,
        f21_pillars=pillars,
        f21_total_score=total_score,
        f21_grade_band=grade_band,
        f21_action_guidance=action,
        mandatory_dd_gates=dd_gates,
        citation_warnings=validate_intake_citations(intake),
        benchmark_market_cap_rate_pct=float(ac_bench.get("market_cap_rate_midwest_pct", 7.75)),
    )
