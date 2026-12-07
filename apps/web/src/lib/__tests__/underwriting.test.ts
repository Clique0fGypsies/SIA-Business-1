import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DEBT, dscrStatus, mortgageConstant, priceGuidance, runWhatIf } from "../underwriting.ts";
import { distanceMiles, toCsv } from "../outreach.ts";

test("mortgageConstant returns positive annual constant for standard 30y loan", () => {
  const k = mortgageConstant(0.0675, 30);
  assert.ok(k > 0.075 && k < 0.082, `Unexpected mortgage constant: ${k}`);
});

test("runWhatIf computes DSCR, CoC, Debt Yield and Entry Cap deterministically", () => {
  const res = runWhatIf(
    518_600,
    1_012_400,
    84,
    { offerPrice: 6_000_000, interestRate: 0.0675, exitCap: 0.065, haircut: 0 },
    DEFAULT_DEBT,
  );
  assert.equal(res.adjustedNoi, 518_600);
  assert.equal(res.loan, 3_900_000);
  assert.ok(res.dscr > 1.25, `Expected DSCR > 1.25 at $6.0M, got ${res.dscr}`);
  assert.equal(dscrStatus(res.dscr).label, "PASS");
  assert.ok(res.debtYield > 0.13);
});

test("priceGuidance returns non-decreasing 3-band guidance", () => {
  const bands = priceGuidance(
    518_600,
    { offerPrice: 7_200_000, interestRate: 0.0675, exitCap: 0.065, haircut: 0.02 },
    DEFAULT_DEBT,
  );
  assert.equal(bands.length, 3);
  assert.ok(bands[0].price <= bands[1].price);
  assert.ok(bands[1].price <= bands[2].price);
});

test("toCsv escapes commas and quotes properly", () => {
  const csv = toCsv(["Address", "Note"], [['123 Main, Apt "A"', "Sample"]]);
  assert.equal(csv, 'Address,Note\r\n"123 Main, Apt ""A""",Sample');
});

test("distanceMiles returns ~0 for identical coordinates and realistic Omaha-Lincoln distance", () => {
  assert.ok(distanceMiles(41.2565, -95.9345, 41.2565, -95.9345) < 0.001);
  const mi = distanceMiles(41.2565, -95.9345, 40.8136, -96.7026);
  assert.ok(mi > 45 && mi < 60, `Expected Omaha-Lincoln ~50 mi, got ${mi}`);
});
