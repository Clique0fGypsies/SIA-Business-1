import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  buildScreenerDealFromFinancials,
  deterministicExtractFromPages,
  screenerDealToOmPackage,
} from "../screener-engine.ts";
import { buildScreenerWorkbook } from "../workbook.ts";
import { readOpsState, signPayload, verifySignedPayload, writeOpsState } from "../workspace-store.ts";

test("deterministicExtractFromPages + buildScreenerDealFromFinancials parses multi-page VDR text with citations", () => {
  const pages = [
    "Harborview Self-Storage Portfolio\n1420 Harbor Ave, Omaha, NE 68102\nAsking Price: $4,250,000\nTotal Units: 160 units",
    "Financial Summary\nEffective Gross Income: $610,000\nOperating Expenses: $215,000\nNet Operating Income: $395,000",
  ];

  const extracted = deterministicExtractFromPages(pages, "Harborview_OM.pdf");
  assert.equal(extracted.askingPrice, 4_250_000);
  assert.equal(extracted.units, 160);
  assert.equal(extracted.grossIncome, 610_000);
  assert.equal(extracted.operatingExpenses, 215_000);
  assert.ok(extracted.citationPrefix?.includes("[Harborview_OM.pdf, p."));

  const deal = buildScreenerDealFromFinancials(extracted);
  assert.equal(deal.units, 160);
  assert.equal(deal.egiRunRate, 610_000);
  assert.ok(deal.noiRunRate > 0 && deal.noiRunRate < 400_000);
  assert.ok(deal.brokerReplyDraft.includes("Harborview"));
});

test("screenerDealToOmPackage converts any ScreenerDeal into a standalone 10-yr OmDealPackage without BUE fallback", () => {
  const deal = buildScreenerDealFromFinancials({
    sourceType: "manual",
    sourceLabel: "Manual Entry: Dodge Industrial",
    extractionMethod: "Manual",
    propertyName: "Dodge Industrial Park",
    address: "8800 W Dodge Rd, Omaha, NE",
    propertyType: "Industrial",
    units: 12,
    askingPrice: 3_600_000,
    grossIncome: 480_000,
    operatingExpenses: 140_000,
  });

  const om = screenerDealToOmPackage(deal, { offerPrice: 3_300_000, interestRate: 0.065, exitCap: 0.0725 });
  assert.equal(om.title, "Dodge Industrial Park");
  assert.equal(om.siaTargetPrice, 3_300_000);
  assert.equal(om.facilities.length, 1);
  assert.equal(om.facilities[0].name, "Dodge Industrial Park");
  assert.equal(om.dcfYears.length, 11);
  assert.ok(!om.title.includes("BUE"));
  assert.ok(om.dcfSummary.leveredIrrReconciled > 0);
});

test("buildScreenerWorkbook exports dynamic active deal instead of hardcoded SAMPLE_DEAL", async () => {
  const customDeal = buildScreenerDealFromFinancials({
    sourceType: "pdf",
    sourceLabel: "Uploaded VDR: Custom_Plaza.pdf",
    extractionMethod: "Deterministic VDR Page Parser",
    propertyName: "Custom Plaza Center",
    address: "500 Farnam St, Omaha, NE",
    propertyType: "Retail",
    units: 18,
    askingPrice: 2_800_000,
    grossIncome: 390_000,
    operatingExpenses: 120_000,
    citationPrefix: "[Custom_Plaza.pdf, p. 2]",
  });

  const xlsxBuf = await buildScreenerWorkbook({
    deal: customDeal,
    inputs: { offerPrice: 2_600_000, interestRate: 0.0675, exitCap: 0.075, haircut: 0.01 },
  });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf.buffer.slice(xlsxBuf.byteOffset, xlsxBuf.byteOffset + xlsxBuf.byteLength) as ArrayBuffer);
  const execSheet = wb.getWorksheet("1_Executive_Summary");
  assert.ok(execSheet);
  assert.equal(execSheet.getRow(4).getCell(2).value, "Custom Plaza Center");
  assert.equal(execSheet.getRow(5).getCell(2).value, 18);

  const pnlSheet = wb.getWorksheet("2_PnL_Bridge");
  assert.ok(pnlSheet);
  const headerA1 = String(pnlSheet.getRow(1).getCell(1).value ?? "");
  assert.ok(headerA1.includes("Custom Plaza Center"));
  assert.ok(!headerA1.includes("Sample Maple Creek"));
});

test("workspace-store HMAC signing and ops state roundtrip persist cleanly", async () => {
  const token = signPayload(JSON.stringify({ embargoHours: 48 }));
  const verified = verifySignedPayload<{ embargoHours: number }>(token);
  assert.equal(verified?.embargoHours, 48);

  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal(verifySignedPayload(tampered), null);

  const res = await writeOpsState({
    embargoHours: 48,
    refundDecisions: { "RF-1041": { decision: "APPROVED", updatedAt: "2026-12-07T00:00:00Z" } },
    monthlyChecklist: { m1: true },
  });
  assert.equal(res.state.embargoHours, 48);
  assert.equal(res.state.refundDecisions["RF-1041"]?.decision, "APPROVED");
  assert.equal(res.state.monthlyChecklist.m1, true);

  const loaded = await readOpsState();
  assert.equal(loaded.embargoHours, 48);
});
