import ExcelJS from "exceljs";
import { SAMPLE_DEAL } from "./sample-screener.ts";
import type { ScreenerDeal } from "./screener-types.ts";
import { DEFAULT_DEBT, priceGuidance, runWhatIf, type WhatIfInputs } from "./underwriting.ts";

export type WorkbookExportParams = {
  deal?: ScreenerDeal;
  propertyName?: string;
  address?: string;
  units?: number;
  inputs: WhatIfInputs;
};

/**
 * Builds a 7-tab live-formula .xlsx workbook dynamically from the active ScreenerDeal.
 * Never hardcodes SAMPLE_DEAL when a parsed/uploaded/manual deal is supplied.
 */
export async function buildScreenerWorkbook(params: WorkbookExportParams): Promise<Buffer> {
  const activeDeal: ScreenerDeal = params.deal ?? {
    ...SAMPLE_DEAL,
    sourceType: "sample",
    sourceLabel: "Default Sample Deal",
    extractionMethod: "Sample Template",
  };

  const propName = params.propertyName || activeDeal.propertyName;
  const address = params.address || activeDeal.address;
  const units = Number(params.units) > 0 ? Number(params.units) : activeDeal.units;

  const wb = new ExcelJS.Workbook();
  wb.creator = "Select Intelligence Analytics (SIA)";
  wb.created = new Date();

  const res = runWhatIf(activeDeal.noiRunRate, activeDeal.egiRunRate, units, params.inputs, DEFAULT_DEBT);
  const bands = priceGuidance(res.adjustedNoi, params.inputs, DEFAULT_DEBT);

  // Tab 1: Executive Summary
  const t1 = wb.addWorksheet("1_Executive_Summary");
  t1.columns = [{ width: 34 }, { width: 22 }, { width: 28 }, { width: 42 }];
  t1.addRow([`SELECT INTELLIGENCE ANALYTICS (SIA) — FORENSIC SCREENER (${activeDeal.sourceLabel})`]);
  t1.addRow(["DISCLAIMER", "Informational underwriting software only. Not investment, legal, or brokerage advice."]);
  t1.addRow([]);
  t1.addRow(["Property", propName, "Address", address]);
  t1.addRow(["Units", units, "F21 Forensic Score", `${activeDeal.f21Score} / 100 (${activeDeal.f21Verdict})`]);
  t1.addRow(["Offer Price", params.inputs.offerPrice, "Entry Cap Rate", { formula: "B9/B6" }]);
  t1.addRow(["Loan (65% LTV)", { formula: "B6*0.65" }, "Equity + 2% Closing", { formula: "B6*0.37" }]);
  t1.addRow(["Interest Rate", params.inputs.interestRate, "Exit Cap Rate", params.inputs.exitCap]);
  t1.addRow(["Adjusted SIA NOI", res.adjustedNoi, "Annual Debt Service", res.annualDebtService]);
  t1.addRow(["DSCR", { formula: "B9/D9" }, "Debt Yield", { formula: "B9/B7" }]);
  t1.addRow(["Cash-on-Cash", { formula: "(B9-D9)/D7" }, "Price / Unit", { formula: "B6/B5" }]);
  t1.getCell("B6").numFmt = "$#,##0";
  t1.getCell("B7").numFmt = "$#,##0";
  t1.getCell("D7").numFmt = "$#,##0";
  t1.getCell("B8").numFmt = "0.00%";
  t1.getCell("D8").numFmt = "0.00%";
  t1.getCell("B9").numFmt = "$#,##0";
  t1.getCell("D9").numFmt = "$#,##0";
  t1.getCell("D6").numFmt = "0.00%";
  t1.getCell("B10").numFmt = '0.00"x"';
  t1.getCell("D10").numFmt = "0.00%";
  t1.getCell("B11").numFmt = "0.00%";
  t1.getCell("D11").numFmt = "$#,##0";

  // Tab 2: P&L Forensic Bridge
  const t2 = wb.addWorksheet("2_PnL_Bridge");
  t2.columns = [
    { width: 38 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 28 },
  ];
  t2.addRow([
    `Line Item (${activeDeal.propertyName})`,
    "Verified Actual",
    "SIA Run-Rate",
    "Broker Pro Forma",
    "SIA vs Broker",
    "Epistemic Tag",
    "Citation",
  ]);
  activeDeal.bridge.forEach((row, idx) => {
    const r = idx + 2;
    t2.addRow([
      row.lineItem,
      row.verifiedActual ?? "",
      row.siaRunRate,
      row.brokerProForma,
      { formula: `C${r}-D${r}` },
      row.tag,
      row.citation,
    ]);
    t2.getCell(`B${r}`).numFmt = "$#,##0;($#,##0)";
    t2.getCell(`C${r}`).numFmt = "$#,##0;($#,##0)";
    t2.getCell(`D${r}`).numFmt = "$#,##0;($#,##0)";
    t2.getCell(`E${r}`).numFmt = "$#,##0;($#,##0)";
  });

  // Tab 3: Rent Roll Audit
  const t3 = wb.addWorksheet("3_Rent_Roll_Audit");
  t3.columns = [{ width: 26 }, { width: 10 }, { width: 12 }, { width: 15 }, { width: 18 }, { width: 16 }, { width: 18 }, { width: 26 }];
  t3.addRow(["Unit Type", "Units", "Avg SqFt", "In-Place Rent", "Broker Market", "SIA Comp Rent", "Annual In-Place", "Citation"]);
  activeDeal.rentRoll.forEach((u, idx) => {
    const r = idx + 2;
    t3.addRow([u.unitType, u.units, u.avgSqft, u.inPlaceRent, u.brokerMarketRent, u.siaCompRent, { formula: `B${r}*D${r}*12` }, u.citation]);
    t3.getCell(`D${r}`).numFmt = "$#,##0";
    t3.getCell(`E${r}`).numFmt = "$#,##0";
    t3.getCell(`F${r}`).numFmt = "$#,##0";
    t3.getCell(`G${r}`).numFmt = "$#,##0";
  });
  const rrTotalRow = activeDeal.rentRoll.length + 2;
  t3.addRow([
    "TOTAL",
    activeDeal.rentRoll.length > 0 ? { formula: `SUM(B2:B${rrTotalRow - 1})` } : units,
    "",
    "",
    "",
    "",
    activeDeal.rentRoll.length > 0 ? { formula: `SUM(G2:G${rrTotalRow - 1})` } : activeDeal.egiRunRate,
    "",
  ]);
  t3.getCell(`G${rrTotalRow}`).numFmt = "$#,##0";

  // Tab 4: F21 Forensic Scorecard
  const t4 = wb.addWorksheet("4_F21_Scorecard");
  t4.columns = [{ width: 10 }, { width: 32 }, { width: 10 }, { width: 10 }, { width: 14 }, { width: 24 }, { width: 52 }];
  t4.addRow(["Code", "Framework Pillar", "Score", "Max", "Tag", "Citation", "Forensic Finding"]);
  activeDeal.scorecard.forEach((c) => {
    t4.addRow([c.code, c.label, c.score, c.maxScore, c.tag, c.citation, c.finding]);
  });
  const scRow = activeDeal.scorecard.length + 2;
  t4.addRow([
    "TOTAL",
    "PAIO F21 Composite",
    activeDeal.scorecard.length > 0 ? { formula: `SUM(C2:C${scRow - 1})` } : activeDeal.f21Score,
    activeDeal.scorecard.length > 0 ? { formula: `SUM(D2:D${scRow - 1})` } : 100,
    "",
    "",
    "",
  ]);

  // Tab 5: Debt & Refi Stress
  const t5 = wb.addWorksheet("5_Debt_Refi_Stress");
  t5.columns = [{ width: 24 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
  t5.addRow(["Rate Scenario", "Interest Rate", "Annual Debt Svc", "DSCR", "Cash-on-Cash"]);
  [-0.005, 0, 0.005, 0.01].forEach((delta, idx) => {
    const rate = Math.max(0.03, params.inputs.interestRate + delta);
    const scen = runWhatIf(activeDeal.noiRunRate, activeDeal.egiRunRate, units, { ...params.inputs, interestRate: rate }, DEFAULT_DEBT);
    const r = idx + 2;
    t5.addRow([
      delta === 0 ? "Base What-If" : `${delta > 0 ? "+" : ""}${Math.round(delta * 10000)} bps`,
      rate,
      scen.annualDebtService,
      { formula: `'1_Executive_Summary'!B9/C${r}` },
      { formula: `('1_Executive_Summary'!B9-C${r})/'1_Executive_Summary'!D7` },
    ]);
    t5.getCell(`B${r}`).numFmt = "0.00%";
    t5.getCell(`C${r}`).numFmt = "$#,##0";
    t5.getCell(`D${r}`).numFmt = '0.00"x"';
    t5.getCell(`E${r}`).numFmt = "0.00%";
  });

  // Tab 6: Price Guidance Bands
  const t6 = wb.addWorksheet("6_Price_Guidance");
  t6.columns = [{ width: 22 }, { width: 18 }, { width: 16 }, { width: 44 }];
  t6.addRow(["Guidance Band (ILLUSTRATIVE)", "Implied Price", "Price / Unit", "Basis"]);
  bands.forEach((b, idx) => {
    const r = idx + 2;
    t6.addRow([b.label, b.price, { formula: `B${r}/'1_Executive_Summary'!B5` }, b.basis]);
    t6.getCell(`B${r}`).numFmt = "$#,##0";
    t6.getCell(`C${r}`).numFmt = "$#,##0";
  });

  // Tab 7: Kill-Switch DD Questions
  const t7 = wb.addWorksheet("7_DD_Kill_Switch");
  t7.columns = [{ width: 26 }, { width: 52 }, { width: 44 }, { width: 22 }];
  t7.addRow(["Topic", "5-Minute Kill-Switch Question", "Red-Flag Answer", "Citation"]);
  activeDeal.killSwitchQuestions.forEach((q) => {
    t7.addRow([q.topic, q.question, q.redFlagAnswer, q.citation]);
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
