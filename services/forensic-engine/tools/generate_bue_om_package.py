#!/usr/bin/env python3
"""
Generate the complete BUE, LLC Offering Memorandum Package in OneDrive and
enrich the Persistent SIA Shelf with verified Missouri Valley / Blair / Council Bluffs
self-storage street-rate comps and submarket intelligence.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from om_generator import (
    AudienceMode,
    generate_om_docx,
    generate_om_supplement_xlsx,
    parse_bue_workbook,
    render_om_markdown,
)

SKILL_DIR = Path(r"C:\Users\luchs\.gemini\config\skills\sia-investment-analysis")
SHELF_DIR = SKILL_DIR / "shelf"
SHELF_SCRIPT = SKILL_DIR / "scripts" / "sia_shelf.py"
VALIDATE_EXCEL_SCRIPT = SKILL_DIR / "scripts" / "validate_excel.py"

ONEDRIVE_OM_DIR = Path(
    r"c:\Users\luchs\OneDrive\.0 Select Intelligence Agency\24x7 Autonomous Ventures\Sample_OM_BUE_LLC_Missouri_Valley_Storage"
)


def run_shelf(args: list[str]) -> None:
    cmd = [sys.executable, str(SHELF_SCRIPT), "--shelf-dir", str(SHELF_DIR)] + args
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    if res.stdout.strip():
        print(res.stdout.strip().splitlines()[-1])


def enrich_shelf_storage_comps() -> None:
    comps = [
        {
            "type": "lease",
            "asset_class": "self-storage",
            "name": "Keep It Safe Storage - Missouri Valley IA",
            "city": "Missouri Valley",
            "state": "IA",
            "submarket": "Harrison County / US-30 Corridor",
            "date": "2026-10-28",
            "rent_psf": 6.30,
            "lease_type": "Gross Monthly Storage",
            "source": "VERIFIED_LOCAL_PRIMARY_DOC - bue_llc_missouri_valley_underwriting.xlsx (Tab 3)",
            "notes": (
                "F21 Tag: VERIFIED_LOCAL_PRIMARY_DOC. 801 W Huron St, Missouri Valley IA (0.4 mi from Willow Park). "
                "Q4 2026 street rates: 6x9/5x10 $60/mo, 8x20/10x15 $90/mo, 10x20 Drive-Up $105/mo ($6.30/SF/yr), "
                "10x24/10x25 $120/mo, 11x30/10x30 $145/mo, Outdoor RV/Boat $60/mo."
            ),
        },
        {
            "type": "lease",
            "asset_class": "self-storage",
            "name": "Blair NE Hwy 30 Self-Storage",
            "city": "Blair",
            "state": "NE",
            "submarket": "Washington County / US-30 West",
            "date": "2026-10-28",
            "rent_psf": 6.90,
            "lease_type": "Gross Monthly Storage",
            "source": "VERIFIED_LOCAL_PRIMARY_DOC - bue_llc_missouri_valley_underwriting.xlsx (Tab 3)",
            "notes": (
                "F21 Tag: VERIFIED_LOCAL_PRIMARY_DOC. 13 mi W via US-30. "
                "Q4 2026 drive-up street rates: 5x10 $65/mo, 10x15 $95/mo, 10x20 Drive-Up $115/mo ($6.90/SF/yr), "
                "10x25 $135/mo, 10x30 $165/mo, Outdoor RV $65/mo."
            ),
        },
        {
            "type": "lease",
            "asset_class": "self-storage",
            "name": "Council Bluffs I-29 North Self-Storage Market Avg",
            "city": "Council Bluffs",
            "state": "IA",
            "submarket": "Pottawattamie County / I-29 North",
            "date": "2026-10-28",
            "rent_psf": 7.92,
            "lease_type": "Gross Monthly Storage",
            "source": "VERIFIED_LOCAL_PRIMARY_DOC - bue_llc_missouri_valley_underwriting.xlsx (Tab 3)",
            "notes": (
                "F21 Tag: VERIFIED_LOCAL_PRIMARY_DOC. 22 mi S along I-29. "
                "Q4 2026 drive-up street rates: 5x10 $72/mo, 10x15 $110/mo, 10x20 $132/mo ($7.92/SF/yr), "
                "10x25 $155/mo, 10x30 $185/mo, Outdoor RV $75/mo."
            ),
        },
    ]
    for c in comps:
        run_shelf([
            "add-comp",
            "--type", c["type"],
            "--asset-class", c["asset_class"],
            "--name", c["name"],
            "--city", c["city"],
            "--state", c["state"],
            "--submarket", c["submarket"],
            "--date", c["date"],
            "--rent-psf", str(c["rent_psf"]),
            "--lease-type", c["lease_type"],
            "--source", c["source"],
            "--notes", c["notes"],
        ])

    run_shelf([
        "add-market",
        "--asset-class", "self-storage",
        "--city", "Missouri Valley",
        "--state", "IA",
        "--submarket", "Missouri Valley IA Self-Storage Submarket",
        "--date", "2026-10-28",
        "--vacancy", "2.4",
        "--absorption", "High Utilization (97.6% Physical Occ.)",
        "--rent-growth", "3.5",
        "--source", "VERIFIED_LOCAL_PRIMARY_DOC - bue_llc_missouri_valley_underwriting.xlsx",
        "--notes", (
            "F21 Tag: VERIFIED_LOCAL_PRIMARY_DOC. Supply-constrained US-30 / I-29 corridor; "
            "BUE portfolio 97.6% physically occupied with 11.4% delinquent dead storage; "
            "Iowa 7% sales tax passthrough & 4-parcel $150k commercial rollback tier create immediate NOI upside."
        ),
    ])
    run_shelf(["reindex"])


def generate_onedrive_package() -> None:
    ONEDRIVE_OM_DIR.mkdir(parents=True, exist_ok=True)
    model = parse_bue_workbook()

    docx_path = ONEDRIVE_OM_DIR / "BUE_LLC_Missouri_Valley_SIA_Offering_Memorandum.docx"
    xlsx_path = ONEDRIVE_OM_DIR / "BUE_LLC_Missouri_Valley_SIA_OM_Financial_Supplement.xlsx"
    md_path = ONEDRIVE_OM_DIR / "BUE_LLC_Missouri_Valley_SIA_Offering_Memorandum.md"
    teaser_path = ONEDRIVE_OM_DIR / "BUE_LLC_PreNDA_Blind_Teaser.md"

    generate_om_docx(
        model,
        docx_path,
        audience_mode=AudienceMode.LP_CAPITAL_RAISE,
        redact_tenant_pii=True,
        reconcile_yr10_payoff=True,
        blind_teaser=False,
    )
    print(f"Generated Word OM: {docx_path}")

    generate_om_supplement_xlsx(
        model,
        xlsx_path,
        redact_tenant_pii=True,
        reconcile_yr10_payoff=True,
    )
    print(f"Generated Excel Supplement: {xlsx_path}")

    md_text = render_om_markdown(
        model,
        audience_mode=AudienceMode.LP_CAPITAL_RAISE,
        redact_tenant_pii=True,
        reconcile_yr10_payoff=True,
        blind_teaser=False,
    )
    md_path.write_text(md_text, encoding="utf-8")
    print(f"Generated Markdown OM: {md_path}")

    teaser_text = render_om_markdown(
        model,
        audience_mode=AudienceMode.SELL_SIDE_LISTING,
        redact_tenant_pii=True,
        reconcile_yr10_payoff=True,
        blind_teaser=True,
    )
    teaser_path.write_text(teaser_text, encoding="utf-8")
    print(f"Generated Pre-NDA Blind Teaser: {teaser_path}")

    res = subprocess.run([sys.executable, str(VALIDATE_EXCEL_SCRIPT), str(xlsx_path)], capture_output=True, text=True)
    print(res.stdout)
    if res.returncode != 0:
        raise RuntimeError(f"validate_excel.py failed: {res.stderr}")


def main() -> int:
    enrich_shelf_storage_comps()
    generate_onedrive_package()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
