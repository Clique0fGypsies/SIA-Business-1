# Select Intelligence Analytics (SIA) — Cloud Monorepo (Phase 1)

**Master Brand:** Select Intelligence Analytics (SIA) · PAIO Multi-Framework Synthesis (F01–F36-B)

## Product Architecture

- **Product 1 (`/signal`):** **Select Intelligence Analytics (SIA) — Signal** — *24-Hour CRE Sale Records, Distress, Permit & Debt-Maturity Intelligence*
- **Product 2 (`/screener`):** **Select Intelligence Analytics (SIA) — Forensic Screener** — *Automated OM, Rent-Roll & PAIO F01–F36-B Deal Underwriting*
- **Principal Ops (`/admin`):** **SIA Command Center** — *60-minute/month traffic-light ops dashboard*

## Workspace Layout

```text
sia-cloud/
├── apps/web/                 # Next.js 16 production web app (SIA Signal, Forensic Screener, Command Center)
├── packages/db/              # PostgreSQL + PostGIS + Supabase RLS migrations
└── services/
    ├── signal-sync/          # 24h county daily sale-records & distress/CMBS sync worker
    └── forensic-engine/      # PAIO F01-F36-B OM / rent-roll underwriting & Excel workbook engine
```

## Running the Web App (`apps/web`)

```bash
cd apps/web
cp .env.example .env.local
npm install
npm run dev
```

### Verification Commands

```bash
cd apps/web
npm run typecheck
npm run lint
npm run test
npm run build
```

## Accessibility & Field Ergonomics (WCAG 2.2 AA+)

- **Theme Switcher:** Standard Light (AA+), **Outdoor Sunlight High-Contrast Mode (>= 7:1 AAA)**, and **OLED Dark Mode**.
- **Colorblind-Safe Indicators:** Every status indicator pairs explicit glyphs (`✔`, `▲`, `✖`, `◆`) and text pills (`VERIFIED`, `PRO FORMA`, `DD GATE`, `PASS`, `WATCH`, `FAIL`) with `+/-` signed prefixes — never color alone.
- **Touch & Keyboard:** All interactive controls enforce `>= 44x44px` tap targets, visible keyboard focus rings, ARIA live regions, semantic `<table>` bridges, and a `Ctrl/Cmd+K` quick-jump palette.

## Mandatory Non-Advisory Disclaimer

Select Intelligence Analytics (SIA) provides automated public-record aggregation and informational underwriting software only. SIA is not a registered investment adviser, broker-dealer, licensed real estate brokerage, appraiser, lender, or law firm. All sample data shown in Phase 1 UI views is clearly labeled as fictional sample data.
