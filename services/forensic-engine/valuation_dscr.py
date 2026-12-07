"""
Stage 04 Deterministic Valuation, Live Treasury/SOFR DSCR Stress Test & 3-Band Price Guidance.

100% deterministic Python math:
  - Optional live fetch of U.S. Treasury 10Y/5Y Daily Par Yield Curve & NY Fed SOFR
    (with deterministic offline fallback so tests never flake).
  - Exact monthly P&I amortization (`annual_debt_service`), 1.25x Base / 1.15x Bear DSCR
    stress test, Debt Yield, Cash-on-Cash, and 10-Year Tri-Case (Bull/Base/Bear) DCF + IRR.
  - 3-Band Price Guidance (Opening Anchor Bid, Target Settlement, Walk-Away Ceiling)
    + Track B Contingent Earnout Bridge.
  - 4-Slider What-If Recalculation (`recalculate_what_if`).
"""

from __future__ import annotations

import csv
import datetime
import io
import math
from typing import Any

import requests
from pydantic import BaseModel

from f21_audit import F21AuditResult
from intake import DealIntake


class MacroRates(BaseModel):
    ust_10y_pct: float
    ust_5y_pct: float
    sofr_pct: float
    as_of_date: str
    source: str
    is_live: bool = False


class ScenarioMetrics(BaseModel):
    name: str
    probability_weight: float
    year1_noi: float
    year1_dscr: float
    year1_coc_pct: float
    debt_yield_pct: float
    exit_cap_pct: float
    levered_irr_pct: float
    equity_multiple: float


class PriceGuidanceBands(BaseModel):
    asking_price: float
    opening_anchor_bid: float
    target_settlement: float
    walk_away_ceiling: float
    track_b_earnout_headline: float
    opening_cap_rate_pct: float
    target_cap_rate_pct: float
    walk_away_cap_rate_pct: float
    max_debt_sized_price_base_125x: float
    max_debt_sized_price_bear_115x: float


class ValuationResult(BaseModel):
    macro_rates: MacroRates
    interest_rate_pct: float
    ltv_pct: float
    amortization_years: int
    closing_costs_pct: float
    target_loan_amount: float
    target_equity_required: float
    target_annual_debt_service: float
    asking_price_base_dscr: float
    asking_price_bear_dscr: float
    target_price_base_dscr: float
    target_price_bear_dscr: float
    price_guidance: PriceGuidanceBands
    tri_case: list[ScenarioMetrics]
    expected_irr_pct: float
    expected_equity_multiple: float


class WhatIfResult(BaseModel):
    offer_price: float
    interest_rate_pct: float
    exit_cap_pct: float
    vacancy_expense_haircut_pct: float
    adjusted_year1_noi: float
    going_in_cap_pct: float
    loan_amount: float
    equity_required: float
    annual_debt_service: float
    dscr: float
    bear_dscr: float
    debt_yield_pct: float
    cash_on_cash_pct: float
    levered_irr_pct: float
    equity_multiple: float
    passes_125x_base: bool
    passes_115x_bear: bool


def fetch_live_macro_rates(timeout_sec: float = 5.0, allow_network: bool = True) -> MacroRates:
    """
    Fetch live U.S. Treasury 5Y/10Y yields and NY Fed SOFR (zero API keys).
    Falls back cleanly to documented deterministic baseline if offline/timeout.
    """
    fallback = MacroRates(
        ust_10y_pct=4.35,
        ust_5y_pct=4.15,
        sofr_pct=4.55,
        as_of_date=datetime.date.today().isoformat(),
        source="SIA Deterministic Baseline Fallback (offline/timeout)",
        is_live=False,
    )
    if not allow_network:
        return fallback

    ust_10y = fallback.ust_10y_pct
    ust_5y = fallback.ust_5y_pct
    sofr = fallback.sofr_pct
    as_of = fallback.as_of_date
    live_hits = 0

    try:
        yr = datetime.date.today().year
        ust_url = (
            f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
            f"daily-treasury-rates.csv/{yr}/all?type=daily_treasury_yield_curve&field_tdr_date_value={yr}&page&_format=csv"
        )
        r = requests.get(ust_url, timeout=timeout_sec)
        if r.status_code == 200 and "10 Yr" in r.text:
            rows = list(csv.DictReader(io.StringIO(r.text)))
            if rows:
                latest = rows[0]
                if latest.get("10 Yr"):
                    ust_10y = float(latest["10 Yr"])
                if latest.get("5 Yr"):
                    ust_5y = float(latest["5 Yr"])
                if latest.get("Date"):
                    as_of = latest["Date"]
                live_hits += 1
    except Exception:
        pass

    try:
        r2 = requests.get("https://markets.newyorkfed.org/api/rates/all/latest.json", timeout=timeout_sec)
        if r2.status_code == 200:
            for item in r2.json().get("refRates", []):
                if item.get("type") == "SOFR" and item.get("percentRate") is not None:
                    sofr = float(item["percentRate"])
                    live_hits += 1
                    break
    except Exception:
        pass

    if live_hits > 0:
        return MacroRates(
            ust_10y_pct=ust_10y,
            ust_5y_pct=ust_5y,
            sofr_pct=sofr,
            as_of_date=as_of,
            source="U.S. Treasury Daily Par Yield Curve & NY Fed SOFR",
            is_live=True,
        )
    return fallback


def annual_debt_service(principal: float, annual_rate_pct: float, amort_years: int = 25) -> float:
    """Exact monthly compounding annual P&I debt service (matches Excel -PMT(r/12, n*12, P)*12)."""
    if principal <= 0:
        return 0.0
    r = (annual_rate_pct / 100.0) / 12.0
    n = amort_years * 12
    if r == 0:
        return round(principal / amort_years, 2)
    monthly = principal * (r * (1.0 + r) ** n) / (((1.0 + r) ** n) - 1.0)
    return round(monthly * 12.0, 2)


def remaining_loan_balance(
    principal: float, annual_rate_pct: float, amort_years: int, months_elapsed: int
) -> float:
    """Exact remaining mortgage principal after `months_elapsed` monthly payments."""
    if principal <= 0:
        return 0.0
    r = (annual_rate_pct / 100.0) / 12.0
    n = amort_years * 12
    if months_elapsed >= n:
        return 0.0
    if r == 0:
        return principal * (1.0 - months_elapsed / n)
    factor = ((1.0 + r) ** n - (1.0 + r) ** months_elapsed) / ((1.0 + r) ** n - 1.0)
    return round(principal * factor, 2)


def max_loan_for_dscr(
    noi: float, target_dscr: float, annual_rate_pct: float, amort_years: int = 25
) -> float:
    """Maximum loan principal supported by `noi` at `target_dscr`."""
    if noi <= 0 or target_dscr <= 0:
        return 0.0
    max_ads = noi / target_dscr
    ads_per_dollar = annual_debt_service(1.0, annual_rate_pct, amort_years)
    return round(max_ads / max(1e-9, ads_per_dollar), 2)


def compute_irr(cash_flows: list[float], low: float = -0.95, high: float = 3.0) -> float:
    """Deterministic bisection IRR solver (returns decimal IRR, e.g. 0.155 for 15.5%)."""
    if not cash_flows or all(cf >= 0 for cf in cash_flows) or all(cf <= 0 for cf in cash_flows):
        return 0.0

    def npv(rate: float) -> float:
        return sum(cf / ((1.0 + rate) ** t) for t, cf in enumerate(cash_flows))

    f_low = npv(low)
    f_high = npv(high)
    if f_low * f_high > 0:
        return 0.0

    for _ in range(100):
        mid = (low + high) / 2.0
        f_mid = npv(mid)
        if abs(f_mid) < 1e-7 or abs(high - low) < 1e-8:
            return mid
        if f_low * f_mid < 0:
            high = mid
            f_high = f_mid
        else:
            low = mid
            f_low = f_mid
    return (low + high) / 2.0


def _run_10yr_dcf_scenario(
    name: str,
    weight: float,
    purchase_price: float,
    year1_noi: float,
    noi_growth: float,
    exit_cap_pct: float,
    ltv_pct: float,
    interest_rate_pct: float,
    amort_years: int = 25,
    closing_costs_pct: float = 0.02,
    selling_costs_pct: float = 0.03,
) -> ScenarioMetrics:
    loan = purchase_price * (ltv_pct / 100.0)
    equity = purchase_price * (1.0 - ltv_pct / 100.0 + closing_costs_pct)
    ads = annual_debt_service(loan, interest_rate_pct, amort_years)

    cfs = [-equity]
    total_positive_cf = 0.0
    for yr in range(1, 11):
        noi_t = year1_noi * ((1.0 + noi_growth) ** (yr - 1))
        lev_cf = noi_t - ads
        if yr == 10:
            noi_11 = year1_noi * ((1.0 + noi_growth) ** 10)
            gross_exit = noi_11 / (exit_cap_pct / 100.0)
            net_sale = gross_exit * (1.0 - selling_costs_pct) - remaining_loan_balance(
                loan, interest_rate_pct, amort_years, 120
            )
            lev_cf += net_sale
        cfs.append(lev_cf)
        if lev_cf > 0:
            total_positive_cf += lev_cf

    irr_pct = round(compute_irr(cfs) * 100.0, 2)
    em = round(total_positive_cf / max(1.0, equity), 2)
    dscr = round(year1_noi / max(1.0, ads), 2)
    coc = round(((year1_noi - ads) / max(1.0, equity)) * 100.0, 2)
    dy = round((year1_noi / max(1.0, loan)) * 100.0, 2)

    return ScenarioMetrics(
        name=name,
        probability_weight=weight,
        year1_noi=round(year1_noi, 2),
        year1_dscr=dscr,
        year1_coc_pct=coc,
        debt_yield_pct=dy,
        exit_cap_pct=round(exit_cap_pct, 2),
        levered_irr_pct=irr_pct,
        equity_multiple=em,
    )


def run_valuation_and_dscr(
    intake: DealIntake,
    audit: F21AuditResult,
    ltv_pct: float = 70.0,
    spread_bps: float = 240.0,
    amort_years: int = 25,
    closing_costs_pct: float = 0.02,
    allow_network: bool = False,
) -> ValuationResult:
    """
    Run debt-sizing stress test (1.25x Base / 1.15x Bear), 3-band Price Guidance,
    and F36-B 10-Year Tri-Case DCF anchored to live Treasury/SOFR curves.
    """
    macro = fetch_live_macro_rates(allow_network=allow_network)
    interest_rate_pct = round(macro.ust_5y_pct + (spread_bps / 100.0), 2)

    base_noi = max(1.0, audit.sia_verified_base_noi)
    bear_noi = round(base_noi * 0.88, 2)  # -12% Bear revenue/expense shock
    bull_noi = round(max(audit.audit_t12_conditional_noi, base_noi * 1.08), 2)

    # Max debt-sized price at 1.25x Base DSCR and 1.15x Bear DSCR
    max_loan_base = max_loan_for_dscr(base_noi, 1.25, interest_rate_pct, amort_years)
    max_loan_bear = max_loan_for_dscr(bear_noi, 1.15, interest_rate_pct, amort_years)
    max_price_base = round(max_loan_base / (ltv_pct / 100.0), -3)
    max_price_bear = round(max_loan_bear / (ltv_pct / 100.0), -3)

    # Cap-rate anchored 3-Band Price Guidance
    mkt_cap = audit.benchmark_market_cap_rate_pct
    opening_cap = mkt_cap + 1.50   # wide Bear margin of safety
    target_cap = mkt_cap + 0.75    # risk-adjusted SIA fair value
    walk_cap = mkt_cap + 0.25      # hard cash ceiling

    opening_bid = round(min(base_noi / (opening_cap / 100.0), max_price_bear * 0.90), -3)
    target_settlement = round(min(base_noi / (target_cap / 100.0), max_price_bear * 0.96, max_price_base), -3)
    walk_away_ceiling = round(min(base_noi / (walk_cap / 100.0), max_price_bear, max_price_base), -3)

    # Guarantee monotonic ordering: opening <= target <= walk_away
    target_settlement = max(opening_bid, target_settlement)
    walk_away_ceiling = max(target_settlement, walk_away_ceiling)

    # Track B Contingent Earnout Bridge (capped at 95% of ask or conditional T12 value)
    cond_val = round(audit.audit_t12_conditional_noi / (mkt_cap / 100.0), -3)
    earnout_headline = round(max(walk_away_ceiling, min(intake.property_profile.asking_price.value * 0.95, cond_val)), -3)

    # Debt metrics at Asking Price vs. Target Settlement
    ask_loan = intake.property_profile.asking_price.value * (ltv_pct / 100.0)
    ask_ads = annual_debt_service(ask_loan, interest_rate_pct, amort_years)
    ask_base_dscr = round(base_noi / max(1.0, ask_ads), 2)
    ask_bear_dscr = round(bear_noi / max(1.0, ask_ads), 2)

    tgt_loan = round(target_settlement * (ltv_pct / 100.0), 2)
    tgt_equity = round(target_settlement * (1.0 - ltv_pct / 100.0 + closing_costs_pct), 2)
    tgt_ads = annual_debt_service(tgt_loan, interest_rate_pct, amort_years)
    tgt_base_dscr = round(base_noi / max(1.0, tgt_ads), 2)
    tgt_bear_dscr = round(bear_noi / max(1.0, tgt_ads), 2)

    # 10-Year Tri-Case DCF at SIA Target Settlement
    bull = _run_10yr_dcf_scenario(
        "Bull Case", 0.20, target_settlement, bull_noi, 0.032, mkt_cap - 0.25,
        ltv_pct, interest_rate_pct, amort_years, closing_costs_pct,
    )
    base = _run_10yr_dcf_scenario(
        "Base Case", 0.55, target_settlement, base_noi, 0.025, mkt_cap + 0.50,
        ltv_pct, interest_rate_pct, amort_years, closing_costs_pct,
    )
    bear = _run_10yr_dcf_scenario(
        "Bear Case", 0.25, target_settlement, bear_noi, 0.010, mkt_cap + 1.00,
        ltv_pct, interest_rate_pct, amort_years, closing_costs_pct,
    )
    tri_case = [bull, base, bear]
    e_irr = round(sum(s.probability_weight * s.levered_irr_pct for s in tri_case), 2)
    e_em = round(sum(s.probability_weight * s.equity_multiple for s in tri_case), 2)

    guidance = PriceGuidanceBands(
        asking_price=intake.property_profile.asking_price.value,
        opening_anchor_bid=opening_bid,
        target_settlement=target_settlement,
        walk_away_ceiling=walk_away_ceiling,
        track_b_earnout_headline=earnout_headline,
        opening_cap_rate_pct=round((base_noi / max(1.0, opening_bid)) * 100.0, 2),
        target_cap_rate_pct=round((base_noi / max(1.0, target_settlement)) * 100.0, 2),
        walk_away_cap_rate_pct=round((base_noi / max(1.0, walk_away_ceiling)) * 100.0, 2),
        max_debt_sized_price_base_125x=max_price_base,
        max_debt_sized_price_bear_115x=max_price_bear,
    )

    return ValuationResult(
        macro_rates=macro,
        interest_rate_pct=interest_rate_pct,
        ltv_pct=ltv_pct,
        amortization_years=amort_years,
        closing_costs_pct=closing_costs_pct,
        target_loan_amount=tgt_loan,
        target_equity_required=tgt_equity,
        target_annual_debt_service=tgt_ads,
        asking_price_base_dscr=ask_base_dscr,
        asking_price_bear_dscr=ask_bear_dscr,
        target_price_base_dscr=tgt_base_dscr,
        target_price_bear_dscr=tgt_bear_dscr,
        price_guidance=guidance,
        tri_case=tri_case,
        expected_irr_pct=e_irr,
        expected_equity_multiple=e_em,
    )


def recalculate_what_if(
    base_noi: float,
    offer_price: float,
    interest_rate_pct: float,
    exit_cap_pct: float,
    vacancy_expense_haircut_pct: float = 0.0,
    ltv_pct: float = 70.0,
    amort_years: int = 25,
    closing_costs_pct: float = 0.02,
) -> WhatIfResult:
    """Instant deterministic recalculation for the 4-slider What-If Sandbox."""
    adj_noi = round(max(1.0, base_noi * (1.0 - vacancy_expense_haircut_pct / 100.0)), 2)
    scen = _run_10yr_dcf_scenario(
        "What-If", 1.0, offer_price, adj_noi, 0.025, exit_cap_pct,
        ltv_pct, interest_rate_pct, amort_years, closing_costs_pct,
    )
    loan = round(offer_price * (ltv_pct / 100.0), 2)
    equity = round(offer_price * (1.0 - ltv_pct / 100.0 + closing_costs_pct), 2)
    ads = annual_debt_service(loan, interest_rate_pct, amort_years)
    bear_dscr = round((adj_noi * 0.88) / max(1.0, ads), 2)

    return WhatIfResult(
        offer_price=round(offer_price, 2),
        interest_rate_pct=round(interest_rate_pct, 2),
        exit_cap_pct=round(exit_cap_pct, 2),
        vacancy_expense_haircut_pct=round(vacancy_expense_haircut_pct, 2),
        adjusted_year1_noi=adj_noi,
        going_in_cap_pct=round((adj_noi / max(1.0, offer_price)) * 100.0, 2),
        loan_amount=loan,
        equity_required=equity,
        annual_debt_service=ads,
        dscr=scen.year1_dscr,
        bear_dscr=bear_dscr,
        debt_yield_pct=scen.debt_yield_pct,
        cash_on_cash_pct=scen.year1_coc_pct,
        levered_irr_pct=scen.levered_irr_pct,
        equity_multiple=scen.equity_multiple,
        passes_125x_base=scen.year1_dscr >= 1.25,
        passes_115x_bear=bear_dscr >= 1.15,
    )
