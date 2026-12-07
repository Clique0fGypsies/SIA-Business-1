"""
Human Tacticals Generators for SIA — Forensic Screener:
  1. Citation-Anchored Broker "Price-Chip" Reply Email (protects Target & Walk-Away Ceiling)
  2. 5-Minute Kill-Switch Phone Questions (with "What to Listen For" cues)
  3. Non-Binding LOI Economic Summary Table (populated from SIA price guidance bands)
"""

from __future__ import annotations

from pydantic import BaseModel

from __init__ import NON_ADVISORY_DISCLAIMER
from f21_audit import F21AuditResult
from intake import DealIntake
from valuation_dscr import ValuationResult


class KillSwitchQuestion(BaseModel):
    number: int
    question: str
    anchor_citation: str
    what_to_listen_for: str
    pricing_impact: str


class LoiTermRow(BaseModel):
    term: str
    value: str
    basis: str


class HumanTacticalsPack(BaseModel):
    broker_reply_subject: str
    broker_reply_email: str
    kill_switch_questions: list[KillSwitchQuestion]
    loi_economic_summary: list[LoiTermRow]
    loi_markdown_table: str
    disclaimer: str = NON_ADVISORY_DISCLAIMER


def generate_tacticals(
    intake: DealIntake,
    audit: F21AuditResult,
    val: ValuationResult,
) -> HumanTacticalsPack:
    """Generate broker reply email, 5-min kill-switch phone questions, and non-binding LOI summary."""
    prop = intake.property_profile
    pg = val.price_guidance

    # Top 3 quantified expense/revenue gaps (negative NOI impacts)
    red_flags = sorted(
        [a for a in audit.adjustments if a.noi_impact < -100.0],
        key=lambda x: x.noi_impact,
    )[:4]

    bullet_lines = []
    for adj in red_flags:
        bullet_lines.append(
            f"- **{adj.line_item}** ({adj.citation}): Reported at ${adj.reported_amount:,.0f}/yr vs. "
            f"${adj.normalized_amount:,.0f}/yr normalized ({adj.noi_impact:+,.0f}/yr NOI impact). {adj.rationale}"
        )
    if not bullet_lines:
        bullet_lines.append(
            "- **Baseline Verification:** Requesting trailing 24-month monthly P&Ls and tax bills to confirm underwriting."
        )

    subject = f"Initial Underwriting & Verification Questions — {prop.deal_name} ({prop.address})"

    # IMPORTANT: Strictly protect Target Settlement and Walk-Away Ceiling!
    # Anchor ONLY to Opening Anchor Bid and verified OM/public-record discrepancies.
    email_body = (
        f"Hi {prop.broker_name},\n\n"
        f"Thank you for sharing the package on {prop.deal_name} ({prop.address}, {prop.city}, {prop.state}). "
        f"We completed an initial forensic review of the OM and trailing financials ({', '.join(intake.source_files) or 'uploaded VDR'}). "
        f"We like the submarket fundamentals and want to move decisively, but our lender's underwriting flagged "
        f"several verifiable adjustments between the marketed Pro Forma ({intake.financials.broker_pro_forma_noi.citation}) "
        f"and in-place operations:\n\n"
        + "\n".join(bullet_lines)
        + "\n\n"
        f"At the current asking price of ${pg.asking_price:,.0f} ({prop.asking_price.citation}), "
        f"in-place normalized NOI of ${audit.sia_verified_base_noi:,.0f} sizes to a {val.asking_price_base_dscr:.2f}x Base DSCR "
        f"at {val.interest_rate_pct:.2f}% debt ({val.ltv_pct:.0f}% LTV), which falls short of regional bank 1.25x DSCR covenants.\n\n"
        f"To sharpen our pencil and submit a clean, non-contingent offer, could you share:\n"
        f"1. Last 24 months of monthly P&Ls and prior 2 years of Schedule E / entity tax returns.\n"
        f"2. Most recent {prop.county} County property tax bills and any pending valuation protests.\n"
        f"3. Current commercial property & flood insurance declarations page (FEMA Zone {prop.fema_flood_zone}).\n"
        f"4. Updated aged delinquency ledger and executed lease copies for any non-standard terms.\n\n"
        f"Based on verified in-place cash flow alone, our initial cash indication sits around "
        f"${pg.opening_anchor_bid:,.0f} ({pg.opening_cap_rate_pct:.2f}% verified cap), though we are also open to "
        f"a structured Seller Note / performance bridge if verified trailing cash flow supports a higher headline number. "
        f"Do you have 5 minutes tomorrow to walk through these items?\n\n"
        f"Best regards,\n"
        f"Acquisitions Team (Prepared with Select Intelligence Analytics — SIA)"
    )

    questions = [
        KillSwitchQuestion(
            number=1,
            question=(
                f"What drove the gap between Seller's reported ${intake.financials.reported_property_tax.value:,.0f} tax line "
                f"and {prop.county} County's post-sale reassessment baseline (${audit.normalized_property_tax:,.0f})?"
            ),
            anchor_citation=intake.financials.reported_property_tax.citation,
            what_to_listen_for="Listen for active PILOT exemptions, pending tax appeals, or prior low-basis inheritance.",
            pricing_impact="If no transferable abatement exists, hold firm at Tier 1/Tier 2 pricing.",
        ),
        KillSwitchQuestion(
            number=2,
            question=(
                f"Is the seller currently self-managing ({intake.financials.reported_management_fee.citation} shows "
                f"${intake.financials.reported_management_fee.value:,.0f}), and are any owner payroll or maintenance hours off-book?"
            ),
            anchor_citation=intake.financials.reported_management_fee.citation,
            what_to_listen_for="If seller performs day-to-day maintenance or leasing personally, true OpEx is understated.",
            pricing_impact="Confirms mandatory 6%-8% management fee haircut before sizing debt.",
        ),
        KillSwitchQuestion(
            number=3,
            question=(
                f"Given FEMA Flood Zone {prop.fema_flood_zone}, what is the seller's current annual property + flood "
                f"premium and loss-run history over the past 36 months?"
            ),
            anchor_citation=intake.financials.reported_insurance.citation,
            what_to_listen_for="Watch for carrier non-renewals, high deductibles (>$25k), or excluded flood coverage.",
            pricing_impact="Uninsurable roof or flood exposure triggers an immediate price chip or Walk-Away.",
        ),
        KillSwitchQuestion(
            number=4,
            question=(
                f"Of the ${audit.rent_roll_delinquency_total:,.0f} past-due balance on the rent roll, how many units are "
                f"in active eviction or >60 days delinquent?"
            ),
            anchor_citation="[RentRoll Delinquency Ledger]",
            what_to_listen_for="Distinguish timing-lag subsidy checks from chronic non-payers masking economic vacancy.",
            pricing_impact="Chronic bad debt >5% of EGI pushes offer toward Opening Anchor Bid + escrow holdback.",
        ),
        KillSwitchQuestion(
            number=5,
            question=(
                "What is the seller's real motivation and tax basis—would they consider a 20%-25% subordinated Seller Note "
                "or post-close NOI earnout to bridge the gap to their headline expectation?"
            ),
            anchor_citation=prop.asking_price.citation,
            what_to_listen_for="Long-term owners facing capital gains often prefer installment-sale interest over pure cash.",
            pricing_impact="Unlocks Track B Contingent Bridge without breaching Hard Cash Walk-Away Ceiling.",
        ),
    ]

    loi_rows = [
        LoiTermRow(
            term="Subject Property",
            value=f"{prop.deal_name} — {prop.address}, {prop.city}, {prop.state}",
            basis=f"{prop.units} units | {prop.gross_sf:,.0f} SF | {prop.asset_class.title()}",
        ),
        LoiTermRow(
            term="Tier 1 — Opening Anchor Bid (Cash)",
            value=f"${pg.opening_anchor_bid:,.0f} (${pg.opening_anchor_bid / prop.units:,.0f}/unit)",
            basis=f"{pg.opening_cap_rate_pct:.2f}% SIA Verified Cap | Wide Bear DSCR cushion",
        ),
        LoiTermRow(
            term="Tier 2 — SIA Target Settlement (Fair Value)",
            value=f"${pg.target_settlement:,.0f} (${pg.target_settlement / prop.units:,.0f}/unit)",
            basis=f"{pg.target_cap_rate_pct:.2f}% Cap | {val.target_price_base_dscr:.2f}x Base / {val.target_price_bear_dscr:.2f}x Bear DSCR | E[IRR] {val.expected_irr_pct:.2f}%",
        ),
        LoiTermRow(
            term="Tier 3 — Hard Cash Walk-Away Ceiling",
            value=f"${pg.walk_away_ceiling:,.0f} (DO NOT EXCEED)",
            basis=f"{pg.walk_away_cap_rate_pct:.2f}% Cap | Bounded by 1.25x Base / 1.15x Bear debt sizing",
        ),
        LoiTermRow(
            term="Tier 4 — Track B Contingent Earnout Bridge",
            value=f"Up to ${pg.track_b_earnout_headline:,.0f} Headline",
            basis=f"${pg.opening_anchor_bid:,.0f} closing cash + contingent seller note/earnout tied to audited post-close NOI",
        ),
        LoiTermRow(
            term="Debt & Financing Structure",
            value=f"{val.ltv_pct:.0f}% LTV (${val.target_loan_amount:,.0f}) @ {val.interest_rate_pct:.2f}% / {val.amortization_years}-Yr Amort",
            basis=f"Anchored to {val.macro_rates.ust_5y_pct:.2f}% 5Y UST ({val.macro_rates.as_of_date})",
        ),
        LoiTermRow(
            term="Due Diligence & Closing Window",
            value="45 Days Forensic DD / 30 Days Financing & Close",
            basis=f"F21 Score: {audit.f21_total_score}/100 ({audit.f21_grade_band}) — {len(audit.mandatory_dd_gates)} Mandatory DD Gates",
        ),
    ]

    md_lines = [
        "### Non-Binding LOI Economic Summary (Select Intelligence Analytics — SIA)",
        "",
        "| Economic Term | SIA Indication | Underwriting Basis |",
        "| :--- | :--- | :--- |",
    ]
    for r in loi_rows:
        md_lines.append(f"| **{r.term}** | {r.value} | {r.basis} |")
    md_lines.append("")
    md_lines.append(f"> *{NON_ADVISORY_DISCLAIMER}*")

    return HumanTacticalsPack(
        broker_reply_subject=subject,
        broker_reply_email=email_body,
        kill_switch_questions=questions,
        loi_economic_summary=loi_rows,
        loi_markdown_table="\n".join(md_lines),
    )
