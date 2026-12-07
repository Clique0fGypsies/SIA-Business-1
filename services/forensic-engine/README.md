# Select Intelligence Analytics (SIA) — Forensic Screener Engine

**Product:** `SIA — Forensic Screener` (*Automated OM, Rent-Roll & PAIO F01-F36-B Deal Underwriting*)

Deterministic Python underwriting engine enforcing the strict LLM-vs-Python boundary:
- **Intake (`intake.py`):** Pydantic citation schema (`[File, p. X]`) + messy CSV rent-roll parser.
- **Forensic Audit (`f21_audit.py`):** 100% deterministic post-sale county tax reassessment (NE 100%, IA Tier-1 split-rate rollback, SD 85%), FEMA flood/insurance normalization against `seed/sia_corpus_benchmarks.json`, 3 Earnings Baselines, and 5-pillar `F21` Truth Scorecard (0–100).
- **Valuation & DSCR (`valuation_dscr.py`):** Live U.S. Treasury / NY Fed SOFR debt sizing (`1.25x` Base / `1.15x` Bear DSCR), 10-Yr Tri-Case DCF, 3-band Price Guidance (+ Track B Earnout Bridge), and 4-slider What-If recalculation.
- **Human Tacticals (`tacticals.py`):** Citation-anchored Broker "Price-Chip" Reply email (protects Target & Walk-Away Ceiling), 5-Minute Kill-Switch Phone Questions, and Non-Binding LOI Economic Summary.
- **7-Tab Live-Formula `.xlsx` Generator (`excel_generator.py`):** Institutional `openpyxl` workbook with zero hardcoded derived values, verified by `validate_excel.py`.
- **FastAPI Service (`api.py`):** `/health`, `/benchmarks`, `/screen`, `/sample-screen`, `/what-if`, `/export-xlsx`.

## Run Tests & Generate Sample Workbook
```powershell
cd c:\Users\luchs\Projects\sia-cloud\services\forensic-engine
pytest -v
```
