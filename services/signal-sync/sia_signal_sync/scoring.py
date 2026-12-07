"""Deterministic 0-100 SIA Signal Score engine and Principal First-Look embargo calculator."""

from __future__ import annotations

import datetime
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple


EMBARGO_SCORE_THRESHOLD = 85
ALLOWED_EMBARGO_HOURS = (0, 24, 48)


@dataclass(frozen=True)
class SignalInputs:
    """Structured inputs for deterministic 0-100 SIA Signal scoring."""

    # Primary triggers
    permit_valuation_usd: float = 0.0
    assessment_yoy_pct: float = 0.0
    cmbs_months_to_maturity: Optional[int] = None
    cmbs_dscr: Optional[float] = None
    tax_delinquent_years: int = 0
    is_rapid_sale_flip: bool = False
    sale_to_assessed_ratio: Optional[float] = None

    # Risk / macro modifiers
    in_fema_sfha: bool = False
    is_commercial_asset: bool = True
    stacked_trigger_count: int = 1


def compute_signal_score(inputs: SignalInputs) -> Tuple[int, Dict[str, Any]]:
    """
    Deterministic, auditable 0-100 SIA Signal Score.
    Every point is traceable in `score_components` (F21 epistemic discipline).

    Point budget (capped at 100):
    - Commercial building permit (>= $100k): up to 30 pts
    - Assessment spike (> 15% YoY): up to 25 pts
    - CMBS maturity wall (<= 24 mo) / DSCR stress: up to 35 pts
    - Tax delinquency: up to 25 pts
    - Sale-to-assessed anomaly / rapid flip: up to 20 pts
    - Multi-signal stacking bonus (2+ distinct triggers): +12 pts per extra trigger (cap +24)
    - FEMA SFHA flood-insurance cost shock modifier: +8 pts
    - Non-commercial penalty: -15 pts
    """
    components: Dict[str, Any] = {}
    total = 0

    # 1. Commercial building permit (> $100k)
    if inputs.permit_valuation_usd >= 100_000:
        if inputs.permit_valuation_usd >= 5_000_000:
            pts = 30
        elif inputs.permit_valuation_usd >= 1_000_000:
            pts = 24
        elif inputs.permit_valuation_usd >= 500_000:
            pts = 18
        else:
            pts = 12
        components["commercial_permit_pts"] = pts
        components["permit_valuation_usd"] = round(inputs.permit_valuation_usd, 2)
        total += pts

    # 2. Assessment spike (> 15% YoY)
    if inputs.assessment_yoy_pct > 15.0:
        if inputs.assessment_yoy_pct >= 40.0:
            pts = 25
        elif inputs.assessment_yoy_pct >= 25.0:
            pts = 20
        else:
            pts = 14
        components["assessment_spike_pts"] = pts
        components["assessment_yoy_pct"] = round(inputs.assessment_yoy_pct, 2)
        total += pts

    # 3. CMBS maturity wall / DSCR stress
    if inputs.cmbs_months_to_maturity is not None and inputs.cmbs_months_to_maturity <= 24:
        if inputs.cmbs_months_to_maturity <= 6:
            pts = 30
        elif inputs.cmbs_months_to_maturity <= 12:
            pts = 25
        else:
            pts = 18
        if inputs.cmbs_dscr is not None and inputs.cmbs_dscr < 1.25:
            pts += 5
        components["cmbs_maturity_pts"] = pts
        components["cmbs_months_to_maturity"] = inputs.cmbs_months_to_maturity
        if inputs.cmbs_dscr is not None:
            components["cmbs_dscr"] = round(inputs.cmbs_dscr, 2)
        total += pts

    # 4. Tax delinquency
    if inputs.tax_delinquent_years >= 1:
        pts = min(25, 15 + (inputs.tax_delinquent_years - 1) * 5)
        components["tax_delinquency_pts"] = pts
        components["tax_delinquent_years"] = inputs.tax_delinquent_years
        total += pts

    # 5. Rapid sale flip or distressed sale-to-assessed ratio (< 0.75 or > 1.50)
    sale_pts = 0
    if inputs.is_rapid_sale_flip:
        sale_pts += 15
        components["rapid_sale_flip"] = True
    if inputs.sale_to_assessed_ratio is not None:
        if inputs.sale_to_assessed_ratio < 0.75:
            sale_pts += 15
            components["below_assessed_discount_ratio"] = round(inputs.sale_to_assessed_ratio, 3)
        elif inputs.sale_to_assessed_ratio > 1.50:
            sale_pts += 10
            components["reassessment_shock_ratio"] = round(inputs.sale_to_assessed_ratio, 3)
    if sale_pts:
        sale_pts = min(20, sale_pts)
        components["sale_anomaly_pts"] = sale_pts
        total += sale_pts

    # 6. Multi-signal stacking bonus (only when multiple distinct signals fire)
    active_triggers = max(
        inputs.stacked_trigger_count,
        sum(
            1
            for k in (
                "commercial_permit_pts",
                "assessment_spike_pts",
                "cmbs_maturity_pts",
                "tax_delinquency_pts",
                "sale_anomaly_pts",
            )
            if k in components
        ),
    )
    if active_triggers >= 2:
        stack_pts = min(24, (active_triggers - 1) * 12)
        components["stacking_bonus_pts"] = stack_pts
        components["active_trigger_count"] = active_triggers
        total += stack_pts

    # 7. FEMA SFHA flood-zone insurance shock modifier
    if inputs.in_fema_sfha:
        components["fema_sfha_pts"] = 8
        total += 8

    # 8. Commercial asset filter
    if not inputs.is_commercial_asset:
        components["non_commercial_penalty_pts"] = -15
        total -= 15

    final_score = max(0, min(100, int(round(total))))
    components["final_score"] = final_score
    components["principal_first_look_eligible"] = final_score >= EMBARGO_SCORE_THRESHOLD
    return final_score, components


def compute_embargo_until(
    signal_score: int,
    detected_at: Optional[datetime.datetime] = None,
    first_look_hours: int = 24,
) -> Optional[str]:
    """
    Mirrors SQL function `sia_compute_embargo(score, org_hours)`:
    Signals scoring >= 85 receive a configurable 0h / 24h / 48h Principal First-Look embargo.
    """
    if first_look_hours not in ALLOWED_EMBARGO_HOURS:
        raise ValueError(f"first_look_hours must be one of {ALLOWED_EMBARGO_HOURS}, got {first_look_hours}")
    if signal_score < EMBARGO_SCORE_THRESHOLD or first_look_hours == 0:
        return None
    ts = detected_at or datetime.datetime.now(datetime.timezone.utc)
    return (ts + datetime.timedelta(hours=first_look_hours)).isoformat()


def classify_priority_tier(signal_score: int) -> str:
    if signal_score >= 85:
        return "PRINCIPAL_FIRST_LOOK"
    if signal_score >= 60:
        return "HIGH_PRIORITY"
    if signal_score >= 35:
        return "WATCHLIST"
    return "INFORMATIONAL"
