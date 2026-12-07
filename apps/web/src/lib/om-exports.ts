import ExcelJS from "exceljs";
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { buildGatedOmView } from "./om-parser.ts";
import type { OmAudienceMode, OmDealPackage, OmGateSettings } from "./om-types.ts";

const fmtUsd0 = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(
    Math.round(n),
  );

function makeTable(headers: string[], rows: string[][]): Table {
  const borderSpec = { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" };
  const borders = { top: borderSpec, bottom: borderSpec, left: borderSpec, right: borderSpec };

  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (h) =>
        new TableCell({
          borders,
          shading: { type: ShadingType.CLEAR, fill: "0F4C81" },
          children: [
            new Paragraph({
              children: [new TextRun({ text: h, bold: true, color: "FFFFFF", size: 18 })],
            }),
          ],
        }),
    ),
  });

  const bodyRows = rows.map(
    (row, rIdx) =>
      new TableRow({
        children: row.map(
          (cell) =>
            new TableCell({
              borders,
              shading: rIdx % 2 === 1 ? { type: ShadingType.CLEAR, fill: "F8FAFC" } : undefined,
              children: [
                new Paragraph({
                  children: [new TextRun({ text: cell, size: 18, color: "0F172A" })],
                }),
              ],
            }),
        ),
      }),
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...bodyRows],
  });
}

function heading(text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_2) {
  return new Paragraph({
    heading: level,
    spacing: { before: 260, after: 120 },
    children: [new TextRun({ text, bold: true, color: "0F4C81" })],
  });
}

function bodyPara(text: string, boldPrefix?: string) {
  const children: TextRun[] = [];
  if (boldPrefix) {
    children.push(new TextRun({ text: `${boldPrefix} `, bold: true, size: 20 }));
  }
  children.push(new TextRun({ text, size: 20 }));
  return new Paragraph({ spacing: { after: 100 }, children });
}

export async function buildOmDocxBuffer(
  deal: OmDealPackage,
  gates: OmGateSettings,
  audience: OmAudienceMode,
): Promise<Buffer> {
  const view = buildGatedOmView(deal, gates, audience);
  const yr1Noi = deal.facilities.reduce((a, f) => a + f.siaYr1Noi, 0);
  const yr2Noi = deal.facilities.reduce((a, f) => a + f.siaYr2Noi, 0);

  const sections: Array<Paragraph | Table> = [
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: "SELECT INTELLIGENCE ANALYTICS (SIA) · PAIO MULTI-FRAMEWORK SYNTHESIS (F01–F36-B)",
          bold: true,
          size: 18,
          color: "0F4C81",
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 80 },
      children: [new TextRun({ text: view.displayTitle, bold: true, color: "0F172A" })],
    }),
    bodyPara(`${view.audienceSubtitle} · ${view.displayMarket} · As of ${deal.asOfDate}`),
    bodyPara(
      `Scale: ${deal.totalUnits} Units | ${deal.grossSqft.toLocaleString()} Gross SF | ${(deal.physicalOccupancyPct * 100).toFixed(1)}% Physical Occupancy | Privacy Gates: Tenant PII ${gates.redactTenantPii ? "REDACTED" : "UNREDACTED"} | Loan Payoff Sign: ${gates.reconcileLoanPayoff ? "RECONCILED (-$483,102)" : "RAW WORKBOOK"} | Blind Teaser: ${gates.blindTeaser ? "ON" : "OFF"}`,
      "Deal Snapshot:",
    ),

    heading("1. Executive Thesis & Return Matrix"),
    bodyPara(
      deal.narrativeOverrides?.customThesis ||
        `${view.headlineBasisLabel}: ${fmtUsd0(view.headlineBasisValue)} | Normalized Year 1 NOI: ${fmtUsd0(yr1Noi)} -> Year 2 Stabilized NOI: ${fmtUsd0(yr2Noi)}.`,
      "Executive Thesis & Capitalization:",
    ),
    ...(deal.narrativeOverrides?.customHighlight
      ? [bodyPara(deal.narrativeOverrides.customHighlight, "Sponsor Highlight:")]
      : []),
    ...(deal.narrativeOverrides?.contactName || deal.narrativeOverrides?.contactEmail
      ? [
          bodyPara(
            `${deal.narrativeOverrides?.contactName ?? "Sponsor Team"} | ${deal.narrativeOverrides?.contactEmail ?? ""} | ${deal.narrativeOverrides?.contactPhone ?? ""}`,
            "Deal Contact:",
          ),
        ]
      : []),
    makeTable(
      ["Metric", "At Ask ($1.00M)", view.hideBuyerCeilings ? "Pro Forma Stabilized" : "At SIA Target ($825K)", "Self-Managed", "Hurdle", "Verdict"],
      deal.returnMatrix.map((r) => [
        r.metric,
        r.atAsk,
        r.atTarget,
        r.selfManaged,
        r.hurdle,
        view.hideBuyerCeilings && r.verdict.toLowerCase().includes("fail") ? "Market Upside" : r.verdict,
      ]),
    ),

    heading("2. Portfolio Facility Breakdown & Allocation"),
    makeTable(
      ["Facility", "Units", "Gross SF", "NRSF", audience === "sell_side" ? "Allocated Ask" : "SIA Target Alloc.", "Yr 2 Stabilized NOI"],
      deal.facilities.map((f) => [
        gates.blindTeaser ? f.blindName : `${f.name} (${f.address})`,
        String(f.units),
        f.grossSqft.toLocaleString(),
        f.nrsf.toLocaleString(),
        fmtUsd0(audience === "sell_side" ? f.sellerAsk : f.siaTargetAllocation),
        fmtUsd0(f.siaYr2Noi),
      ]),
    ),

    heading("3. Core Forensic Value-Creation Catalysts & Risk Mitigants"),
    ...deal.forensicFindings.map((f) =>
      bodyPara(gates.blindTeaser ? f.blindSummary : f.summary, `${f.id}. ${f.title}:`),
    ),
  ];

  if (deal.storableRecon.length > 0) {
    sections.push(
      heading("4. Storable Easy 10-Month Bank/Software Cash Verification"),
      makeTable(
        ["Account", "10-Mo Cash/Check", "10-Mo ACH/CC", "10-Mo Total", "Annualized Run-Rate", "Variance vs Est."],
        deal.storableRecon.map((r) => [
          gates.blindTeaser ? r.blindAccount : r.account,
          fmtUsd0(r.cashCheck),
          fmtUsd0(r.electronicAch),
          fmtUsd0(r.ytd10MoTotal),
          fmtUsd0(r.annualizedRunRate),
          fmtUsd0(r.variance),
        ]),
      ),
    );
  }

  if (deal.dcfYears.length > 0) {
    sections.push(
      heading("5. 10-Year Institutional DCF Summary"),
      bodyPara(
        `Unlevered IRR: ${(deal.dcfSummary.unleveredIrr * 100).toFixed(2)}% (${deal.dcfSummary.unleveredEm.toFixed(2)}x EM) | Levered IRR (${gates.reconcileLoanPayoff ? "Reconciled" : "Raw"}): ${(view.leveredIrr * 100).toFixed(2)}% (${view.leveredEm.toFixed(2)}x EM) | Year 10 Levered CF: ${fmtUsd0(view.yr10LeveredCf)}.`,
        "10-Year Return Summary:",
      ),
      makeTable(
        ["Period", "EGI", "OpEx", "NOI", "Debt Svc", "Levered CF", "DSCR"],
        deal.dcfYears.map((y) => [
          y.label,
          fmtUsd0(y.egi),
          fmtUsd0(y.totalOpex),
          fmtUsd0(y.noi),
          fmtUsd0(y.debtService),
          fmtUsd0(gates.reconcileLoanPayoff ? y.totalLeveredCfReconciled : y.totalLeveredCfRaw),
          y.dscr ? `${y.dscr.toFixed(2)}x` : "-",
        ]),
      ),
    );
  }

  if (deal.delinquencies.length > 0) {
    sections.push(
      heading(`6. Delinquency Audit Ledger (${deal.delinquentUnitsCount} Units | ${fmtUsd0(deal.delinquentTotalBalance)} Past Due)`),
      makeTable(
        ["Facility", "Unit", "Size", "Tenant", "Contract", "Std Rate", "Past Due", "Iowa Code Ch. 578A Remedy"],
        deal.delinquencies.map((d) => [
          gates.blindTeaser ? d.blindFacility : d.facility,
          d.unitNumber,
          d.unitSize,
          gates.redactTenantPii ? d.redactedTenantLabel : d.rawTenantName,
          fmtUsd0(d.contractRate),
          fmtUsd0(d.stdRate),
          fmtUsd0(d.pastDueBalance),
          d.remedy,
        ]),
      ),
    );
  }

  if (deal.taxParcels.length > 0) {
    sections.push(
      heading("7. Harrison County 4-Parcel Tax Rollback Moat & FEMA Zone AE"),
      makeTable(
        ["Parcel", "Parcel ID", "2025 Assessed", "Tier-1 Cap", "2025 Net Taxable", "Tax + Drainage", "FEMA Zone"],
        deal.taxParcels.map((p) => [
          gates.blindTeaser ? p.blindName : p.propertyName,
          gates.blindTeaser ? "REDACTED-PARCEL-ID" : p.parcelId,
          fmtUsd0(p.assessed2025),
          fmtUsd0(p.tier1RollbackCap),
          fmtUsd0(p.netTaxable2025),
          fmtUsd0(p.taxPlusDrainage),
          p.femaFloodZone,
        ]),
      ),
    );
  }

  if (!view.hideBuyerCeilings && deal.triCase.length > 0) {
    sections.push(
      heading("8. SIA F36-B Tri-Case Scenario Matrix"),
      makeTable(
        ["Scenario", "Weight", "Price", "Yr 2 NOI", "Yr 2 DSCR", "10-Yr IRR", "Equity Multiple"],
        deal.triCase.map((t, idx) => {
          const isBase = idx === 1;
          const irr = isBase ? view.leveredIrr : t.irr10YrReconciled;
          const em = isBase ? view.leveredEm : t.emReconciled;
          return [
            t.name,
            `${Math.round(t.weight * 100)}%`,
            fmtUsd0(t.purchasePrice),
            fmtUsd0(t.yr2Noi),
            `${t.yr2Dscr.toFixed(2)}x`,
            `${(irr * 100).toFixed(2)}%`,
            `${em.toFixed(2)}x`,
          ];
        }),
      ),
    );
  }

  sections.push(
    heading("9. Confidentiality & Mandatory Non-Advisory Disclaimer"),
    bodyPara(
      "Select Intelligence Analytics (SIA) provides automated public-record aggregation and informational underwriting software only. SIA is not a registered investment adviser, broker-dealer, licensed real estate brokerage, appraiser, lender, or law firm. All recipients must independently verify county tax records, flood determinations, rent rolls, and legal remedies prior to transacting.",
      "Mandatory Notice:",
    ),
  );

  const doc = new Document({
    creator: "Select Intelligence Analytics (SIA)",
    title: `${view.displayTitle} — ${view.audienceSubtitle}`,
    sections: [{ children: sections }],
  });

  return await Packer.toBuffer(doc);
}

export async function buildOmWorkbookBuffer(
  deal: OmDealPackage,
  gates: OmGateSettings,
  audience: OmAudienceMode,
): Promise<Buffer> {
  const view = buildGatedOmView(deal, gates, audience);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Select Intelligence Analytics (SIA)";
  wb.created = new Date();

  // Tab 1: Executive Summary
  const t1 = wb.addWorksheet("1_OM_Exec_Summary");
  t1.columns = [{ width: 38 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 22 }];
  t1.addRow([`SELECT INTELLIGENCE ANALYTICS (SIA) — ${view.audienceSubtitle.toUpperCase()}`]);
  t1.addRow([view.displayTitle, view.displayMarket, `Units: ${deal.totalUnits}`, `Gross SF: ${deal.grossSqft}`]);
  t1.addRow(["Gates", `PII Redact: ${gates.redactTenantPii ? "ON" : "OFF"}`, `Payoff Reconciled: ${gates.reconcileLoanPayoff ? "ON" : "OFF"}`, `Blind: ${gates.blindTeaser ? "ON" : "OFF"}`]);
  t1.addRow([]);
  t1.addRow(["Assumption", "Value", "Notes"]);
  t1.addRow(["Headline Basis ($)", audience === "sell_side" ? deal.askingPrice : deal.siaTargetPrice, view.headlineBasisLabel]);
  t1.addRow(["Closing + CapEx ($)", deal.closingCosts + deal.day1Capex, "2% closing + day-1 locks/signage"]);
  t1.addRow(["Total Capitalized Cost ($)", { formula: "B6+B7" }, "All-In Basis"]);
  t1.addRow(["Senior Debt LTV", deal.ltv, "75% Senior Debt"]);
  t1.addRow(["Senior Loan Principal ($)", { formula: "B6*B9" }, "Loan Amount"]);
  t1.addRow(["Sponsor Equity Required ($)", { formula: "B8-B10" }, "Equity Basis"]);
  t1.addRow(["Interest Rate", deal.interestRate, "Fixed Rate"]);
  t1.addRow(["Amortization (Years)", deal.amortYears, "Years"]);
  t1.addRow(["Annual Debt Service ($)", { formula: "-PMT(B12/12,B13*12,B10)*12" }, "Annual P&I"]);
  t1.addRow(["Exit Cap Rate", deal.exitCap, "Year 10 Exit Cap"]);
  t1.getCell("B6").numFmt = "$#,##0";
  t1.getCell("B7").numFmt = "$#,##0";
  t1.getCell("B8").numFmt = "$#,##0";
  t1.getCell("B9").numFmt = "0.0%";
  t1.getCell("B10").numFmt = "$#,##0";
  t1.getCell("B11").numFmt = "$#,##0";
  t1.getCell("B12").numFmt = "0.00%";
  t1.getCell("B14").numFmt = "$#,##0";
  t1.getCell("B15").numFmt = "0.00%";

  // Tab 2: Facility Allocation
  const t2 = wb.addWorksheet("2_Facility_Allocation");
  t2.columns = [{ width: 34 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 18 }];
  t2.addRow(["Facility", "Units", "Gross SF", "NRSF", "Basis Alloc ($)", "Yr 1 NOI", "Yr 2 Stabilized NOI"]);
  deal.facilities.forEach((f, idx) => {
    const r = idx + 2;
    t2.addRow([
      gates.blindTeaser ? f.blindName : `${f.name} (${f.address})`,
      f.units,
      f.grossSqft,
      f.nrsf,
      audience === "sell_side" ? f.sellerAsk : f.siaTargetAllocation,
      f.siaYr1Noi,
      f.siaYr2Noi,
    ]);
    t2.getCell(`E${r}`).numFmt = "$#,##0";
    t2.getCell(`F${r}`).numFmt = "$#,##0";
    t2.getCell(`G${r}`).numFmt = "$#,##0";
  });
  const totRow2 = deal.facilities.length + 2;
  t2.addRow([
    "PORTFOLIO TOTAL",
    { formula: `SUM(B2:B${totRow2 - 1})` },
    { formula: `SUM(C2:C${totRow2 - 1})` },
    { formula: `SUM(D2:D${totRow2 - 1})` },
    { formula: `SUM(E2:E${totRow2 - 1})` },
    { formula: `SUM(F2:F${totRow2 - 1})` },
    { formula: `SUM(G2:G${totRow2 - 1})` },
  ]);
  ["E", "F", "G"].forEach((col) => {
    t2.getCell(`${col}${totRow2}`).numFmt = "$#,##0";
  });

  // Tab 3: 10-Yr DCF (Live Excel Formulas with Reconciled Sign)
  const t3 = wb.addWorksheet("3_10Yr_DCF_Model");
  t3.columns = [{ width: 38 }, ...Array.from({ length: 11 }, () => ({ width: 14 }))];
  t3.addRow(["Cash Flow Line Item", ...deal.dcfYears.map((y) => y.label)]);
  t3.addRow(["Effective Gross Income (EGI)", ...deal.dcfYears.map((y) => y.egi)]);
  t3.addRow(["Total Operating Expenses", ...deal.dcfYears.map((y) => y.totalOpex)]);
  t3.addRow([
    "Net Operating Income (NOI)",
    ...deal.dcfYears.map((_, i) => {
      const col = String.fromCharCode(66 + i);
      return { formula: `${col}2-${col}3` };
    }),
  ]);
  t3.addRow([
    "Annual Senior Debt Service",
    0,
    ...deal.dcfYears.slice(1).map(() => ({ formula: "'1_OM_Exec_Summary'!$B$14" })),
  ]);
  t3.addRow([
    "Levered Operating Cash Flow",
    0,
    ...deal.dcfYears.slice(1).map((_, i) => {
      const col = String.fromCharCode(67 + i);
      return { formula: `${col}4-${col}5` };
    }),
  ]);
  t3.addRow([
    "Unlevered Acquisition / Net Exit Proceeds",
    { formula: "-'1_OM_Exec_Summary'!B8" },
    ...deal.dcfYears.slice(1, 10).map(() => 0),
    deal.dcfYears[10]?.exitProceedsNet ?? 0,
  ]);
  t3.addRow([
    "Senior Loan Payoff Magnitude at Exit",
    0,
    ...deal.dcfYears.slice(1, 10).map(() => 0),
    deal.dcfSummary.loanPayoffAtExit,
  ]);
  const payoffSign = gates.reconcileLoanPayoff ? "-" : "+";
  t3.addRow([
    `Total Levered Cash Flow (${gates.reconcileLoanPayoff ? "Reconciled -Payoff" : "Raw +Payoff"})`,
    { formula: "-'1_OM_Exec_Summary'!B11" },
    ...deal.dcfYears.slice(1).map((_, i) => {
      const col = String.fromCharCode(67 + i);
      return { formula: `${col}6+${col}7${payoffSign}${col}8` };
    }),
  ]);
  t3.addRow(["10-Yr Levered IRR", { formula: "IRR(B9:L9)" }]);
  t3.addRow(["10-Yr Levered Equity Multiple", { formula: "SUM(C9:L9)/(-B9)" }]);
  for (let r = 2; r <= 9; r++) {
    for (let c = 2; c <= 12; c++) {
      t3.getRow(r).getCell(c).numFmt = "$#,##0;($#,##0);\"-\"";
    }
  }
  t3.getCell("B10").numFmt = "0.00%";
  t3.getCell("B11").numFmt = "0.00\"x\"";

  // Tab 4: Delinquency Audit Ledger (PII Redacted by Default)
  const t4 = wb.addWorksheet("4_Delinquency_Ledger");
  t4.columns = [{ width: 24 }, { width: 10 }, { width: 12 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 44 }];
  t4.addRow(["Facility", "Unit #", "Size", "Tenant", "Contract", "Std Rate", "Past Due", "Remedy"]);
  deal.delinquencies.forEach((d, idx) => {
    const r = idx + 2;
    t4.addRow([
      gates.blindTeaser ? d.blindFacility : d.facility,
      d.unitNumber,
      d.unitSize,
      gates.redactTenantPii ? d.redactedTenantLabel : d.rawTenantName,
      d.contractRate,
      d.stdRate,
      d.pastDueBalance,
      d.remedy,
    ]);
    t4.getCell(`E${r}`).numFmt = "$#,##0";
    t4.getCell(`F${r}`).numFmt = "$#,##0";
    t4.getCell(`G${r}`).numFmt = "$#,##0";
  });
  const delTot = deal.delinquencies.length + 2;
  t4.addRow([
    "TOTAL DELINQUENT",
    `${deal.delinquencies.length} Units`,
    "",
    "",
    deal.delinquencies.length ? { formula: `SUM(E2:E${delTot - 1})` } : 0,
    deal.delinquencies.length ? { formula: `SUM(F2:F${delTot - 1})` } : 0,
    deal.delinquencies.length ? { formula: `SUM(G2:G${delTot - 1})` } : 0,
    "Iowa Code Ch. 578A Lien Enforcement",
  ]);
  t4.getCell(`G${delTot}`).numFmt = "$#,##0";

  // Tab 5: Tax Rollback & Flood Risk
  const t5 = wb.addWorksheet("5_Tax_Rollback_Flood");
  t5.columns = [{ width: 28 }, { width: 18 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 24 }];
  t5.addRow(["Property", "Parcel ID", "2025 Assessed", "Tier-1 Cap (44.53%)", "Tier-2 (90%)", "Net Taxable", "FEMA Zone"]);
  deal.taxParcels.forEach((p, idx) => {
    const r = idx + 2;
    t5.addRow([
      gates.blindTeaser ? p.blindName : p.propertyName,
      gates.blindTeaser ? "REDACTED" : p.parcelId,
      p.assessed2025,
      { formula: `MIN(C${r},150000)*0.445347` },
      { formula: `MAX(0,C${r}-150000)*0.9` },
      { formula: `D${r}+E${r}` },
      p.femaFloodZone,
    ]);
    t5.getCell(`C${r}`).numFmt = "$#,##0";
    t5.getCell(`D${r}`).numFmt = "$#,##0";
    t5.getCell(`E${r}`).numFmt = "$#,##0";
    t5.getCell(`F${r}`).numFmt = "$#,##0";
  });

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
