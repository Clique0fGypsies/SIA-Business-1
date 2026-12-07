"""Unit tests for deterministic 0-100 SIA Signal Score & Principal First-Look embargo."""

import datetime
import pytest

from sia_signal_sync.scoring import (
    SignalInputs,
    classify_priority_tier,
    compute_embargo_until,
    compute_signal_score,
)


def test_single_commercial_permit_over_100k():
    score, comps = compute_signal_score(SignalInputs(permit_valuation_usd=650_000))
    assert score == 18
    assert comps["commercial_permit_pts"] == 18
    assert comps["principal_first_look_eligible"] is False


def test_assessment_spike_over_15_pct():
    score, comps = compute_signal_score(SignalInputs(assessment_yoy_pct=27.5))
    assert score == 20
    assert comps["assessment_spike_pts"] == 20

    # Below threshold -> 0
    low_score, _ = compute_signal_score(SignalInputs(assessment_yoy_pct=14.9))
    assert low_score == 0


def test_stacked_distress_triggers_principal_first_look():
    score, comps = compute_signal_score(
        SignalInputs(
            permit_valuation_usd=1_250_000,   # 24
            assessment_yoy_pct=32.0,          # 20
            cmbs_months_to_maturity=8,        # 25
            cmbs_dscr=1.08,                   # +5 -> 30
            in_fema_sfha=True,                # +8
            # 3 active triggers -> +24 stacking bonus -> raw 106 -> capped at 100
        )
    )
    assert score == 100
    assert comps["principal_first_look_eligible"] is True
    assert comps["stacking_bonus_pts"] == 24
    assert classify_priority_tier(score) == "PRINCIPAL_FIRST_LOOK"


def test_embargo_hours_validation_and_calculation():
    ts = datetime.datetime(2026, 12, 6, 10, 0, tzinfo=datetime.timezone.utc)
    assert compute_embargo_until(84, detected_at=ts, first_look_hours=24) is None
    assert compute_embargo_until(85, detected_at=ts, first_look_hours=0) is None
    assert compute_embargo_until(85, detected_at=ts, first_look_hours=24) == "2026-12-07T10:00:00+00:00"
    assert compute_embargo_until(92, detected_at=ts, first_look_hours=48) == "2026-12-08T10:00:00+00:00"

    with pytest.raises(ValueError):
        compute_embargo_until(90, detected_at=ts, first_look_hours=12)
