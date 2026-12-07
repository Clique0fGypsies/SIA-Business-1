"""CLI entrypoint for Select Intelligence Analytics (SIA) — Signal 24h Sync Engine."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Optional, Sequence

from .daily_sales_sync import DailySalesSyncEngine, write_sync_outputs
from .scoring import SignalInputs, classify_priority_tier, compute_embargo_until, compute_signal_score


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="sia-signal-sync",
        description="Select Intelligence Analytics (SIA) — Signal 24h Daily Sale-Records & Distress Sync Engine",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_sync = sub.add_parser("sync", help="Run live beachhead sync & write sample_daily_feed.json + county_coverage_matrix.md")
    p_sync.add_argument("--since-days", type=int, default=None, help="Optional delta lookback window in days")
    p_sync.add_argument("--limit", type=int, default=15, help="Max records per upstream source (default: 15)")
    p_sync.add_argument("--first-look-hours", type=int, choices=[0, 24, 48], default=24, help="Principal First-Look embargo hours")
    p_sync.add_argument("--output-dir", default="output", help="Output directory for JSON feed & coverage matrix")
    p_sync.add_argument("--no-macro", action="store_true", help="Skip Treasury/NY Fed macro fetch")
    p_sync.add_argument("--no-fema", action="store_true", help="Skip FEMA NFHL point spot-checks")
    p_sync.add_argument("--push-supabase", action="store_true", help="Upsert results to Supabase using SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY")

    p_score = sub.add_parser("score", help="Compute deterministic 0-100 SIA Signal Score for ad-hoc inputs")
    p_score.add_argument("--permit-usd", type=float, default=0.0)
    p_score.add_argument("--assessment-yoy", type=float, default=0.0)
    p_score.add_argument("--cmbs-months", type=int, default=None)
    p_score.add_argument("--cmbs-dscr", type=float, default=None)
    p_score.add_argument("--tax-delinquent-years", type=int, default=0)
    p_score.add_argument("--fema-sfha", action="store_true")
    p_score.add_argument("--first-look-hours", type=int, choices=[0, 24, 48], default=24)

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "sync":
        engine = DailySalesSyncEngine(first_look_hours=args.first_look_hours)
        payload = engine.run_sync(
            since_days=args.since_days,
            limit_per_source=args.limit,
            include_macro=not args.no_macro,
            include_fema=not args.no_fema,
            push_to_supabase=args.push_supabase,
        )
        paths = write_sync_outputs(payload, Path(args.output_dir))
        print(json.dumps({"summary": payload["summary"], "outputs": paths}, indent=2))
        return 0

    if args.command == "score":
        score, components = compute_signal_score(
            SignalInputs(
                permit_valuation_usd=args.permit_usd,
                assessment_yoy_pct=args.assessment_yoy,
                cmbs_months_to_maturity=args.cmbs_months,
                cmbs_dscr=args.cmbs_dscr,
                tax_delinquent_years=args.tax_delinquent_years,
                in_fema_sfha=args.fema_sfha,
            )
        )
        out = {
            "signal_score": score,
            "priority_tier": classify_priority_tier(score),
            "embargo_until": compute_embargo_until(score, first_look_hours=args.first_look_hours),
            "score_components": components,
        }
        print(json.dumps(out, indent=2))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
