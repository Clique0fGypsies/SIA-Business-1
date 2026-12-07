import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import {
  buildGatedOmView,
  computeIrr,
  parseSiaCsvText,
  parseSiaWorkbookBuffer,
} from "../om-parser.ts";
import { buildOmDocxBuffer, buildOmWorkbookBuffer } from "../om-exports.ts";

const WORKBOOK_PATH = path.resolve(process.cwd(), "src/data/bue_llc_underwriting.xlsx");

test("parseSiaWorkbookBuffer parses staged BUE LLC 7-tab workbook and reconciles Yr 10 loan payoff", async () => {
  const buf = fs.readFileSync(WORKBOOK_PATH);
  const deal = await parseSiaWorkbookBuffer(buf, "bue_llc_underwriting.xlsx");

  assert.equal(deal.facilities.length, 4);
  assert.equal(deal.totalUnits, 123);
  assert.equal(deal.grossSqft, 25268);
  assert.equal(deal.delinquencies.length, 14);
  assert.equal(deal.delinquentTotalBalance, 8470);

  // Raw workbook had +$483,101.97 added instead of deducted
  assert.ok(Math.abs(deal.dcfSummary.loanPayoffAtExit - 483101.97) < 1);
  assert.ok(Math.abs(deal.dcfSummary.yr10LeveredCfRaw - 2434649.4) < 1);
  assert.ok(Math.abs(deal.dcfSummary.leveredEmRaw - 12.72) < 0.02);
  assert.ok(Math.abs(deal.dcfSummary.leveredIrrRaw - 0.368) < 0.002);

  // Reconciled deducts -$483,101.97 at Year 10
  assert.ok(Math.abs(deal.dcfSummary.yr10LeveredCfReconciled - 1468445.45) < 1);
  assert.ok(Math.abs(deal.dcfSummary.leveredEmReconciled - 8.715) < 0.02);
  assert.ok(deal.dcfSummary.leveredIrrReconciled > 0.31 && deal.dcfSummary.leveredIrrReconciled < 0.34);
});

test("buildGatedOmView enforces PII redaction, blind teaser, and sell-side ceiling hiding", async () => {
  const buf = fs.readFileSync(WORKBOOK_PATH);
  const deal = await parseSiaWorkbookBuffer(buf);

  assert.equal(deal.delinquencies[0].redactedTenantLabel, "Tenant 01 [4-Unit Concentration]");
  assert.equal(deal.delinquencies[4].redactedTenantLabel, "Tenant 05");

  const blindView = buildGatedOmView(
    deal,
    { redactTenantPii: true, reconcileLoanPayoff: true, blindTeaser: true },
    "sell_side",
  );
  assert.equal(blindView.hideBuyerCeilings, true);
  assert.ok(!blindView.displayTitle.includes("BUE"));
  assert.ok(!blindView.preNdaEmailText.includes("1206 W Superior"));
  assert.ok(!blindView.preNdaEmailText.includes("Keith Kobs"));
  assert.ok(Math.abs(blindView.yr10LeveredCf - 1468445.45) < 1);
});

test("computeIrr matches known cash flow IRR", () => {
  const irr = computeIrr([-100, 120]);
  assert.ok(Math.abs(irr - 0.2) < 1e-5);
});

test("parseSiaCsvText parses CSV rent schedule cleanly", () => {
  const csv = [
    "UnitType,Units,MonthlyRent,AskingPrice",
    "10x20 Drive-Up,30,95,750000",
    "10x24 Drive-Up,20,105,750000",
  ].join("\n");
  const deal = parseSiaCsvText(csv, "test_storage.csv");
  assert.equal(deal.totalUnits, 50);
  assert.equal(deal.askingPrice, 750000);
  assert.ok(deal.dcfYears.length === 11);
});

test("OM .docx and .xlsx exports generate valid binaries with zero leaked tenant PII", async () => {
  const buf = fs.readFileSync(WORKBOOK_PATH);
  const deal = await parseSiaWorkbookBuffer(buf);
  const gates = { redactTenantPii: true, reconcileLoanPayoff: true, blindTeaser: false };

  const docxBuf = await buildOmDocxBuffer(deal, gates, "lp_raise");
  assert.ok(docxBuf.byteLength > 2000);
  // OOXML zip magic header "PK"
  assert.equal(docxBuf[0], 0x50);
  assert.equal(docxBuf[1], 0x4b);

  const xlsxBuf = await buildOmWorkbookBuffer(deal, gates, "lender_debt");
  assert.ok(xlsxBuf.byteLength > 2000);
  const wbCheck = new ExcelJS.Workbook();
  await wbCheck.xlsx.load(xlsxBuf.buffer.slice(xlsxBuf.byteOffset, xlsxBuf.byteOffset + xlsxBuf.byteLength) as ArrayBuffer);
  const delinqSheet = wbCheck.getWorksheet("4_Delinquency_Ledger");
  assert.ok(delinqSheet, "Expected 4_Delinquency_Ledger sheet");

  const tenantTexts: string[] = [];
  delinqSheet.eachRow((row) => {
    const val = String(row.getCell(4).value ?? "");
    tenantTexts.push(val);
  });
  const joined = tenantTexts.join("|");
  assert.ok(!joined.includes("Keith Kobs"), "PII leak: Keith Kobs found in redacted export");
  assert.ok(!joined.includes("Shelly Haase"), "PII leak: Shelly Haase found in redacted export");
  assert.ok(joined.includes("Tenant 01 [4-Unit Concentration]"));

  const dcfSheet = wbCheck.getWorksheet("3_10Yr_DCF_Model");
  assert.ok(dcfSheet, "Expected 3_10Yr_DCF_Model sheet");
  const yr10FormulaCell = dcfSheet.getRow(9).getCell(12).value as { formula?: string };
  assert.equal(yr10FormulaCell.formula, "L6+L7-L8");
});
