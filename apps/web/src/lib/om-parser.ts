import ExcelJS from "exceljs";
import type {
  OmAudienceMode,
  OmCapRateRow,
  OmDcfYear,
  OmDealPackage,
  OmDelinquencyRow,
  OmFacility,
  OmForensicFinding,
  OmGateSettings,
  OmNonRevenueRow,
  OmPnlRow,
  OmRegionalComp,
  OmReturnRow,
  OmStorableReconRow,
  OmTaxParcel,
  OmTriCaseScenario,
  OmUnitMixRow,
} from "./om-types.ts";

/** Computes IRR for an annual cash flow series [CF0, CF1, ..., CFn] via Newton-Raphson + bisection fallback. */
export function computeIrr(cashFlows: number[]): number {
  if (cashFlows.length < 2) return 0;
  const hasNeg = cashFlows.some((c) => c < 0);
  const hasPos = cashFlows.some((c) => c > 0);
  if (!hasNeg || !hasPos) return 0;

  const npv = (rate: number) =>
    cashFlows.reduce((acc, cf, idx) => acc + cf / Math.pow(1 + rate, idx), 0);
  const dNpv = (rate: number) =>
    cashFlows.reduce((acc, cf, idx) => (idx === 0 ? acc : acc - (idx * cf) / Math.pow(1 + rate, idx + 1)), 0);

  let guess = 0.2;
  for (let i = 0; i < 60; i++) {
    const val = npv(guess);
    if (Math.abs(val) < 1e-6) return guess;
    const deriv = dNpv(guess);
    if (Math.abs(deriv) < 1e-10) break;
    const next = guess - val / deriv;
    if (!Number.isFinite(next) || next <= -0.95 || next > 5) break;
    if (Math.abs(next - guess) < 1e-8) return next;
    guess = next;
  }

  // Bisection fallback on [-0.90, 2.00]
  let lo = -0.9;
  let hi = 2.0;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (fLo * fHi > 0) return 0;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6) return mid;
    if (fLo * fMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/** Computes annual P&I debt service and ending balance after holdYears for a fixed-rate amortizing loan. */
export function loanAmortSummary(principal: number, annualRate: number, amortYears: number, holdYears: number) {
  const r = annualRate / 12;
  const n = amortYears * 12;
  const k = holdYears * 12;
  if (principal <= 0) return { annualDebtService: 0, endingBalance: 0 };
  if (r <= 0) {
    const annualDebtService = principal / amortYears;
    return {
      annualDebtService,
      endingBalance: Math.max(0, principal - annualDebtService * holdYears),
    };
  }
  const monthlyPmt = (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  const endingBalance = principal * Math.pow(1 + r, k) - monthlyPmt * ((Math.pow(1 + r, k) - 1) / r);
  return {
    annualDebtService: monthlyPmt * 12,
    endingBalance: Math.max(0, endingBalance),
  };
}

function cellVal(ws: ExcelJS.Worksheet, row: number, col: number): unknown {
  const raw = ws.getRow(row).getCell(col).value;
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "object") {
    if ("result" in raw) return raw.result ?? null;
    if ("richText" in raw && Array.isArray(raw.richText)) {
      return raw.richText.map((t: { text?: string }) => t.text ?? "").join("");
    }
    if ("text" in raw) return (raw as { text?: string }).text ?? null;
  }
  return raw;
}

function num(ws: ExcelJS.Worksheet, row: number, col: number, fallback = 0): number {
  const v = cellVal(ws, row, col);
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = Number(v.replace(/[$,%\s,]/g, ""));
    if (Number.isFinite(cleaned)) return cleaned;
  }
  return fallback;
}

function numOrNull(ws: ExcelJS.Worksheet, row: number, col: number): number | null {
  const v = cellVal(ws, row, col);
  if (v === null || v === "" || v === "-") return null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = Number(v.replace(/[$,%\s,]/g, ""));
    if (Number.isFinite(cleaned)) return cleaned;
  }
  return null;
}

function str(ws: ExcelJS.Worksheet, row: number, col: number, fallback = ""): string {
  const v = cellVal(ws, row, col);
  if (v === null || v === undefined) return fallback;
  return String(v).trim();
}

function redactStreetInText(text: string): string {
  return text
    .replace(/BUE,?\s*LLC/gi, "Current Portfolio Owner (Confidential)")
    .replace(/Duane Barrier/gi, "Current Operator / Seller")
    .replace(/1206 W\.?\s*Superior St/gi, "Facility A (Corridor Site 1)")
    .replace(/503 S\.?\s*9th St/gi, "Facility B (Corridor Site 2)")
    .replace(/501 S\.?\s*6th St/gi, "Facility C (Corridor Site 3)")
    .replace(/525 S\.?\s*12th St/gi, "Facility D (Corridor Site 4)")
    .replace(/Willow Park Storage|Willow Park/gi, "Facility A (Core Site 1)")
    .replace(/Secure Storage\s*[-–]?\s*9th( St)?/gi, "Facility B (Core Site 2)")
    .replace(/Secure Storage\s*[-–]?\s*6th( St)?/gi, "Facility C (Core Site 3)")
    .replace(/Secure Storage\s*[-–]?\s*12th( St)?/gi, "Facility D (Add-On Site 4)")
    .replace(/Missouri Valley,?\s*Harrison County,?\s*IA/gi, "US-30 / I-29 Corridor, Harrison County, IA")
    .replace(/Missouri Valley,?\s*IA/gi, "Harrison County, IA");
}

function redactTenantName(rawName: string, index: number, multiUnitCounts: Map<string, number>): string {
  const baseName = rawName.replace(/\s*\(Multi-Unit #\d+\)/i, "").trim();
  const count = multiUnitCounts.get(baseName.toLowerCase()) ?? 1;
  const tag = String(index).padStart(2, "0");
  return count > 1 ? `Tenant ${tag} [${count}-Unit Concentration]` : `Tenant ${tag}`;
}

function blindFacilityLabel(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes("willow")) return "Facility A (Core Site 1)";
  if (s.includes("9th")) return "Facility B (Core Site 2)";
  if (s.includes("6th")) return "Facility C (Core Site 3)";
  if (s.includes("12th")) return "Facility D (Add-On Site 4)";
  return "Portfolio Facility";
}

function parsePortfolioWorkbook(wb: ExcelJS.Workbook, sourceLabel: string): OmDealPackage {
  const s1 = wb.getWorksheet("1_Portfolio_Exec_Summary")!;
  const s2 = wb.getWorksheet("2_Forensic_T12_&_By_Facility")!;
  const s3 = wb.getWorksheet("3_Master_Unit_Mix_&_Rent_Roll")!;
  const s4 = wb.getWorksheet("4_10Yr_Portfolio_Pro_Forma")!;
  const s5 = wb.getWorksheet("5_Delinquency_&_Audit_Ledger")!;
  const s6 = wb.getWorksheet("6_Tax_Rollback_&_Flood_Risk")!;
  const s7 = wb.getWorksheet("7_SIA_TriCase_&_Offer_Matrix")!;

  const askingPrice = num(s1, 5, 2, 1_000_000);
  const siaTargetPrice = num(s1, 6, 2, 825_000);
  const closingCosts = num(s1, 8, 2, siaTargetPrice * 0.02);
  const day1Capex = num(s1, 9, 2, 18_500);
  const allInCost = num(s1, 10, 2, siaTargetPrice + closingCosts + day1Capex);
  const ltv = num(s1, 11, 2, 0.75);
  const loanPrincipal = num(s1, 12, 2, siaTargetPrice * ltv);
  const sponsorEquity = num(s1, 13, 2, allInCost - loanPrincipal);
  const interestRate = num(s1, 14, 2, 0.0675);
  const amortYears = num(s1, 15, 2, 25);
  const holdYears = num(s1, 17, 2, 10);
  const exitCap = num(s1, 18, 2, 0.0825);
  const sellingCostPct = num(s1, 19, 2, 0.03);
  const amort = loanAmortSummary(loanPrincipal, interestRate, amortYears, holdYears);
  const annualDebtService = num(s1, 16, 2, amort.annualDebtService);

  // Facilities from s1 rows 6..9 + s2 columns B, C, D, F
  const facDefs = [
    { idx: 1, s1Row: 6, s2Col: 2, name: "Willow Park Storage", address: "1206 W Superior St", blind: "Facility A (Core Site 1)" },
    { idx: 2, s1Row: 7, s2Col: 3, name: "Secure Storage - 9th St", address: "503 S 9th St", blind: "Facility B (Core Site 2)" },
    { idx: 3, s1Row: 8, s2Col: 4, name: "Secure Storage - 6th St", address: "501 S 6th St", blind: "Facility C (Core Site 3)" },
    { idx: 4, s1Row: 9, s2Col: 6, name: "Secure Storage - 12th St", address: "525 S 12th St", blind: "Facility D (Add-On Site 4)" },
  ];

  const portfolioYr2Noi = num(s2, 34, 11, 94371.32);
  const portfolioYr3Noi = num(s2, 34, 12, 114651.39);
  const portfolioYr1Noi = num(s2, 34, 10, 73423.24);

  const facilities: OmFacility[] = facDefs.map((f) => {
    const ask = num(s2, 5, f.s2Col);
    const share = askingPrice > 0 ? ask / askingPrice : 0.25;
    return {
      index: f.idx,
      name: f.name,
      address: f.address,
      blindName: f.blind,
      units: num(s2, 8, f.s2Col),
      grossSqft: num(s2, 6, f.s2Col),
      nrsf: num(s2, 7, f.s2Col),
      sellerAsk: ask,
      siaTargetAllocation: num(s1, f.s1Row, 8, share * siaTargetPrice),
      seller2026Noi: num(s2, 34, f.s2Col),
      siaYr1Noi: share * portfolioYr1Noi,
      siaYr2Noi: num(s1, f.s1Row, 10, share * portfolioYr2Noi),
      siaYr3Noi: share * portfolioYr3Noi,
    };
  });

  const returnMatrix: OmReturnRow[] = [];
  for (let r = 14; r <= 19; r++) {
    const metric = str(s1, r, 5);
    const fmtVal = (col: number) => {
      const v = num(s1, r, col);
      return r >= 17 && r <= 18 ? `${v.toFixed(2)}x` : `${(v * 100).toFixed(2)}%`;
    };
    returnMatrix.push({
      metric,
      atAsk: fmtVal(6),
      atTarget: fmtVal(7),
      selfManaged: fmtVal(8),
      hurdle: str(s1, r, 9),
      verdict: str(s1, r, 10),
    });
  }

  const forensicFindings: OmForensicFinding[] = [];
  for (let r = 22; r <= 27; r++) {
    const title = str(s1, r, 1);
    const summary = str(s1, r, 4);
    forensicFindings.push({
      id: r - 21,
      title: title.replace(/^\d+\.\s*/, ""),
      summary,
      blindSummary: redactStreetInText(summary),
    });
  }

  const pnlRows: OmPnlRow[] = [];
  for (let r = 12; r <= 35; r++) {
    if (r === 19) continue;
    const lineItem = str(s2, r, 1);
    if (!lineItem) continue;
    const category: OmPnlRow["category"] =
      r === 18 || r === 32 || r === 34 || r === 35 ? "total" : r === 33 ? "ratio" : r < 18 ? "income" : "expense";
    pnlRows.push({
      lineItem,
      category,
      willowPark: numOrNull(s2, r, 2),
      ninthSt: numOrNull(s2, r, 3),
      sixthSt: numOrNull(s2, r, 4),
      twelfthSt: numOrNull(s2, r, 6),
      seller2026: numOrNull(s2, r, 7),
      siaYr1: numOrNull(s2, r, 10),
      siaYr2: numOrNull(s2, r, 11),
      siaYr3: numOrNull(s2, r, 12),
    });
  }

  const storableRecon: OmStorableReconRow[] = [];
  for (let r = 42; r <= 45; r++) {
    const acct = str(s2, r, 1);
    storableRecon.push({
      account: acct,
      blindAccount: redactStreetInText(acct),
      cashCheck: num(s2, r, 2),
      electronicAch: num(s2, r, 3),
      ytd10MoTotal: num(s2, r, 4),
      annualizedRunRate: num(s2, r, 5),
      seller2026Est: num(s2, r, 6),
      variance: num(s2, r, 7),
      lateFees: num(s2, r, 8),
      tenantProtection: num(s2, r, 9),
      manualShare: num(s2, r, 10),
      conclusion: str(s2, r, 11),
    });
  }

  const unitMix: OmUnitMixRow[] = [];
  for (let r = 5; r <= 22; r++) {
    const fac = str(s3, r, 1);
    if (!fac) continue;
    const isSubtotal = fac.toLowerCase().startsWith("subtotal") || fac.toLowerCase().startsWith("total");
    unitMix.push({
      facility: fac,
      unitGroup: str(s3, r, 2),
      unitType: str(s3, r, 3),
      unitSizeSqft: num(s3, r, 4),
      totalUnits: num(s3, r, 5),
      occupiedUnits: num(s3, r, 6),
      vacantUnits: num(s3, r, 7),
      occPct: num(s3, r, 8),
      totalNrsf: num(s3, r, 9),
      inPlaceAvgRent: num(s3, r, 10),
      stdRate: num(s3, r, 11),
      siaTargetRate: num(s3, r, 12),
      monthlyInPlace: num(s3, r, 13),
      monthlyStdGpr: num(s3, r, 14),
      isSubtotal,
    });
  }

  const regionalComps: OmRegionalComp[] = [];
  for (let r = 27; r <= 32; r++) {
    regionalComps.push({
      facility: str(s3, r, 1),
      location: str(s3, r, 2),
      rate5x10: num(s3, r, 3),
      rate8x20: num(s3, r, 4),
      rate10x20: num(s3, r, 5),
      rate10x24: num(s3, r, 6),
      rate11x30: num(s3, r, 7),
      rateOutdoor: num(s3, r, 8),
    });
  }

  // Sheet 4: 10-Year Pro Forma & Year 10 Loan-Payoff Sign Reconciliation
  const dcfYears: OmDcfYear[] = [];
  const rawLeveredStream: number[] = [];
  const reconciledLeveredStream: number[] = [];
  const unleveredStream: number[] = [];
  const selfManagedRawStream: number[] = [];
  const selfManagedReconciledStream: number[] = [];

  for (let yr = 0; yr <= 10; yr++) {
    const col = yr + 2;
    const scheduledGrossRent = num(s4, 8, col);
    const vacancyAndBadDebt = num(s4, 9, col);
    const netRentalIncome = num(s4, 10, col);
    const ancillaryIncome = num(s4, 11, col);
    const tenantProtectionIncome = num(s4, 12, col);
    const egi = num(s4, 13, col);
    const totalOpex = num(s4, 21, col);
    const noi = num(s4, 22, col);
    const debtService = num(s4, 23, col);
    const leveredOpCf = num(s4, 24, col);
    const exitProceedsNet = num(s4, 25, col);
    const loanPayoffCell = num(s4, 26, col);
    const totalUnleveredCf = num(s4, 27, col);
    const totalLeveredCfRaw = num(s4, 28, col);
    const remoteMgmt = num(s4, 19, col);

    // Detect & fix the Year 10 sign inversion (+$483,101.97 added instead of -$483,101.97 deducted)
    const payoffMagnitude = yr === 10 ? Math.abs(loanPayoffCell) : 0;
    const totalLeveredCfReconciled =
      yr === 0
        ? totalLeveredCfRaw
        : yr === 10
          ? leveredOpCf + exitProceedsNet - payoffMagnitude
          : totalLeveredCfRaw;

    rawLeveredStream.push(totalLeveredCfRaw);
    reconciledLeveredStream.push(totalLeveredCfReconciled);
    unleveredStream.push(totalUnleveredCf);
    selfManagedRawStream.push(yr === 0 ? totalLeveredCfRaw : totalLeveredCfRaw + remoteMgmt);
    selfManagedReconciledStream.push(yr === 0 ? totalLeveredCfReconciled : totalLeveredCfReconciled + remoteMgmt);

    dcfYears.push({
      year: yr,
      label: yr === 0 ? "Year 0 (Close)" : `Year ${yr}`,
      gprEscalation: numOrNull(s4, 5, col),
      economicOcc: numOrNull(s4, 6, col),
      scheduledGrossRent,
      vacancyAndBadDebt,
      netRentalIncome,
      ancillaryIncome,
      tenantProtectionIncome,
      egi,
      totalOpex,
      noi,
      debtService,
      leveredOpCf,
      exitProceedsNet,
      loanPayoffRawWorkbook: loanPayoffCell,
      totalUnleveredCf,
      totalLeveredCfRaw,
      totalLeveredCfReconciled,
      dscr: numOrNull(s4, 31, col),
      yieldOnCost: numOrNull(s4, 32, col),
      cashOnCash: numOrNull(s4, 33, col),
    });
  }

  const equityInv = Math.abs(rawLeveredStream[0] || sponsorEquity);
  const rawPosSum = rawLeveredStream.slice(1).reduce((a, b) => a + b, 0);
  const recPosSum = reconciledLeveredStream.slice(1).reduce((a, b) => a + b, 0);
  const smRawSum = selfManagedRawStream.slice(1).reduce((a, b) => a + b, 0);
  const smRecSum = selfManagedReconciledStream.slice(1).reduce((a, b) => a + b, 0);

  const leveredIrrRaw = num(s4, 38, 2, computeIrr(rawLeveredStream));
  const leveredEmRaw = num(s4, 38, 4, rawPosSum / equityInv);
  const leveredIrrReconciled = computeIrr(reconciledLeveredStream);
  const leveredEmReconciled = recPosSum / equityInv;

  // Sheet 5: Delinquencies & Tenant PII Redaction
  const rawDelinqRows: Array<{
    facility: string;
    unitNumber: string;
    unitSize: string;
    nrsf: number;
    rawTenantName: string;
    contractRate: number;
    stdRate: number;
    paidThrough: string;
    pastDueBalance: number;
    remedy: string;
  }> = [];

  const multiUnitCounts = new Map<string, number>();
  for (let r = 5; r <= 18; r++) {
    const rawTenantName = str(s5, r, 5);
    if (!rawTenantName) continue;
    const baseName = rawTenantName.replace(/\s*\(Multi-Unit #\d+\)/i, "").trim().toLowerCase();
    multiUnitCounts.set(baseName, (multiUnitCounts.get(baseName) ?? 0) + 1);
    rawDelinqRows.push({
      facility: str(s5, r, 1),
      unitNumber: str(s5, r, 2),
      unitSize: str(s5, r, 3),
      nrsf: num(s5, r, 4),
      rawTenantName,
      contractRate: num(s5, r, 6),
      stdRate: num(s5, r, 7),
      paidThrough: str(s5, r, 8),
      pastDueBalance: num(s5, r, 9),
      remedy: str(s5, r, 10),
    });
  }

  const delinquencies: OmDelinquencyRow[] = rawDelinqRows.map((row, idx) => ({
    index: idx + 1,
    facility: row.facility,
    blindFacility: blindFacilityLabel(row.facility),
    unitNumber: row.unitNumber,
    unitSize: row.unitSize,
    nrsf: row.nrsf,
    rawTenantName: row.rawTenantName,
    redactedTenantLabel: redactTenantName(row.rawTenantName, idx + 1, multiUnitCounts),
    contractRate: row.contractRate,
    stdRate: row.stdRate,
    paidThrough: row.paidThrough,
    pastDueBalance: row.pastDueBalance,
    remedy: row.remedy,
  }));

  const nonRevenueUnits: OmNonRevenueRow[] = [];
  for (let r = 22; r <= 26; r++) {
    const rawStatus = str(s5, r, 5);
    if (!rawStatus) continue;
    const fac = str(s5, r, 1);
    nonRevenueUnits.push({
      facility: fac,
      blindFacility: blindFacilityLabel(fac),
      unitNumber: str(s5, r, 2),
      unitSize: str(s5, r, 3),
      nrsf: num(s5, r, 4),
      rawStatusLabel: rawStatus,
      redactedStatusLabel: rawStatus.includes("BUE LLC")
        ? "Seller / Owner Occupied Unit"
        : rawStatus.includes("Charity")
          ? "Local Civic / Non-Profit Concession Unit"
          : rawStatus,
      currentRate: num(s5, r, 6),
      stdRate: num(s5, r, 7),
      notes: str(s5, r, 8),
      remedy: str(s5, r, 10),
    });
  }

  // Sheet 6: Tax Rollback & Flood Risk
  const taxParcels: OmTaxParcel[] = [];
  for (let r = 5; r <= 8; r++) {
    const propName = str(s6, r, 1);
    taxParcels.push({
      propertyName: propName,
      blindName: blindFacilityLabel(propName),
      parcelId: str(s6, r, 2),
      assessed2024: num(s6, r, 3),
      assessed2025: num(s6, r, 4),
      yoySurgePct: num(s6, r, 5),
      tier1RollbackCap: num(s6, r, 6),
      tier2Excess: num(s6, r, 7),
      netTaxable2025: num(s6, r, 8),
      taxPlusDrainage: num(s6, r, 9),
      femaFloodZone: str(s6, r, 10),
      siaDovTarget: num(s6, r, 11),
    });
  }

  // Sheet 7: Tri-Case & Cap-Rate Matrix
  const triCase: OmTriCaseScenario[] = [];
  for (let r = 5; r <= 7; r++) {
    const isBase = r === 6;
    triCase.push({
      name: str(s7, r, 1),
      weight: num(s7, r, 2),
      purchasePrice: num(s7, r, 3),
      yr2Noi: num(s7, r, 4),
      exitCap: num(s7, r, 5),
      yr2Dscr: num(s7, r, 6),
      yr2Coc: num(s7, r, 7),
      irr10YrRaw: num(s7, r, 8),
      irr10YrReconciled: isBase ? leveredIrrReconciled : num(s7, r, 8),
      emRaw: num(s7, r, 9),
      emReconciled: isBase ? leveredEmReconciled : num(s7, r, 9),
    });
  }

  const capRateMatrix: OmCapRateRow[] = [];
  for (let r = 13; r <= 18; r++) {
    capRateMatrix.push({
      capRate: num(s7, r, 1),
      willowYr1: num(s7, r, 2),
      willowYr2: num(s7, r, 3),
      ninthYr2: num(s7, r, 4),
      sixthYr2: num(s7, r, 5),
      twelfthYr2: num(s7, r, 6),
      threePropCore: num(s7, r, 7),
      fourPropYr1: num(s7, r, 8),
      fourPropYr2: num(s7, r, 9),
    });
  }

  const totalUnits = facilities.reduce((a, f) => a + f.units, 0) || 123;
  const grossSqft = facilities.reduce((a, f) => a + f.grossSqft, 0) || 25268;
  const netRentableSqft = facilities.reduce((a, f) => a + f.nrsf, 0) || 25646;
  const delinqBalance = delinquencies.reduce((a, d) => a + d.pastDueBalance, 0);
  const delinqSf = delinquencies.reduce((a, d) => a + d.nrsf, 0);
  const delinqUnlocked = delinquencies.reduce((a, d) => a + d.stdRate, 0) * 12;

  return {
    id: "bue-llc-mv-storage",
    sourceLabel,
    title: "BUE, LLC 4-Property Self-Storage Portfolio",
    blindTitle: "4-Property US-30 / I-29 Corridor Self-Storage Portfolio",
    entityName: "BUE, LLC (Missouri Valley Portfolio)",
    blindEntityName: "Confidential Midwest Self-Storage Portfolio",
    market: "Missouri Valley, Harrison County, IA",
    blindMarket: "US-30 / I-29 Corridor — Harrison County, IA",
    asOfDate: "2026-10-28",
    totalUnits,
    grossSqft,
    netRentableSqft,
    physicalOccupancyPct: 0.9756,
    askingPrice,
    siaTargetPrice,
    closingCosts,
    day1Capex,
    allInCost,
    ltv,
    loanPrincipal,
    sponsorEquity,
    interestRate,
    amortYears,
    annualDebtService,
    holdYears,
    exitCap,
    sellingCostPct,
    floodInsuranceBudget: 3600,
    taxRollbackSavingsAnnual: 8058,
    delinquentUnitsCount: delinquencies.length,
    delinquentTotalBalance: delinqBalance,
    delinquentTotalSf: delinqSf,
    delinquencyUnlockedRentAnnual: delinqUnlocked,
    facilities,
    returnMatrix,
    forensicFindings,
    pnlRows,
    storableRecon,
    unitMix,
    regionalComps,
    dcfYears,
    dcfSummary: {
      unleveredIrr: num(s4, 37, 2, computeIrr(unleveredStream)),
      unleveredEm: num(s4, 37, 4, unleveredStream.slice(1).reduce((a, b) => a + b, 0) / allInCost),
      leveredIrrRaw,
      leveredEmRaw,
      leveredIrrReconciled,
      leveredEmReconciled,
      selfManagedIrrRaw: num(s4, 39, 2, computeIrr(selfManagedRawStream)),
      selfManagedEmRaw: num(s4, 39, 4, smRawSum / equityInv),
      selfManagedIrrReconciled: computeIrr(selfManagedReconciledStream),
      selfManagedEmReconciled: smRecSum / equityInv,
      loanPayoffAtExit: dcfYears[10]?.loanPayoffRawWorkbook || amort.endingBalance,
      yr10LeveredCfRaw: dcfYears[10]?.totalLeveredCfRaw || 0,
      yr10LeveredCfReconciled: dcfYears[10]?.totalLeveredCfReconciled || 0,
    },
    delinquencies,
    nonRevenueUnits,
    taxParcels,
    triCase,
    capRateMatrix,
  };
}

/** Parses either the 7-tab BUE, LLC SIA underwriting workbook OR a generic SIA Screener 7-tab `.xlsx`. */
export async function parseSiaWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  sourceLabel = "Uploaded SIA Workbook (.xlsx)",
): Promise<OmDealPackage> {
  const wb = new ExcelJS.Workbook();
  // ExcelJS accepts Node Buffer or ArrayBuffer cleanly across Node and browser builds.
  await wb.xlsx.load(buffer as ArrayBuffer);

  if (wb.getWorksheet("1_Portfolio_Exec_Summary") && wb.getWorksheet("4_10Yr_Portfolio_Pro_Forma")) {
    return parsePortfolioWorkbook(wb, sourceLabel);
  }

  // Fallback parser for generic SIA Screener 7-Tab .xlsx exports (`1_Executive_Summary`, `2_PnL_Bridge`, etc.)
  const sExec = wb.getWorksheet("1_Executive_Summary") ?? wb.worksheets[0];
  if (!sExec) {
    throw new Error("Workbook contains no readable worksheets.");
  }
  const propName = str(sExec, 4, 2) || sourceLabel.replace(/\.(xlsx|xls)$/i, "");
  const address = str(sExec, 4, 4) || "Midwest Commercial Asset";
  const units = Math.max(1, num(sExec, 5, 2, 1));
  const askPrice = num(sExec, 6, 2, 1_000_000);
  const siaNoi = num(sExec, 9, 2, askPrice * 0.085);
  const rate = num(sExec, 8, 2, 0.0675);
  const exitCap = num(sExec, 8, 4, 0.075);
  const ltv = 0.7;
  const loanPrincipal = askPrice * ltv;
  const allIn = askPrice * 1.02;
  const equity = allIn - loanPrincipal;
  const amort = loanAmortSummary(loanPrincipal, rate, 25, 10);

  const dcfYears: OmDcfYear[] = [];
  const recStream: number[] = [-equity];
  const unlevStream: number[] = [-allIn];

  for (let yr = 0; yr <= 10; yr++) {
    if (yr === 0) {
      dcfYears.push({
        year: 0,
        label: "Year 0 (Close)",
        gprEscalation: null,
        economicOcc: null,
        scheduledGrossRent: 0,
        vacancyAndBadDebt: 0,
        netRentalIncome: 0,
        ancillaryIncome: 0,
        tenantProtectionIncome: 0,
        egi: 0,
        totalOpex: 0,
        noi: 0,
        debtService: 0,
        leveredOpCf: 0,
        exitProceedsNet: -allIn,
        loanPayoffRawWorkbook: loanPrincipal,
        totalUnleveredCf: -allIn,
        totalLeveredCfRaw: -equity,
        totalLeveredCfReconciled: -equity,
        dscr: null,
        yieldOnCost: null,
        cashOnCash: null,
      });
      continue;
    }
    const growth = Math.pow(1.03, yr - 1);
    const egi = (siaNoi / 0.62) * growth;
    const opex = egi - siaNoi * growth;
    const noi = egi - opex;
    const opCf = noi - amort.annualDebtService;
    const exitProceeds = yr === 10 ? ((noi * 1.03) / exitCap) * 0.97 : 0;
    const payoff = yr === 10 ? amort.endingBalance : 0;
    const levCf = opCf + exitProceeds - payoff;
    const unlevCf = noi + exitProceeds;
    recStream.push(levCf);
    unlevStream.push(unlevCf);

    dcfYears.push({
      year: yr,
      label: `Year ${yr}`,
      gprEscalation: 0.03,
      economicOcc: 0.93,
      scheduledGrossRent: egi * 1.05,
      vacancyAndBadDebt: -egi * 0.05,
      netRentalIncome: egi,
      ancillaryIncome: 0,
      tenantProtectionIncome: 0,
      egi,
      totalOpex: opex,
      noi,
      debtService: amort.annualDebtService,
      leveredOpCf: opCf,
      exitProceedsNet: exitProceeds,
      loanPayoffRawWorkbook: payoff,
      totalUnleveredCf: unlevCf,
      totalLeveredCfRaw: levCf,
      totalLeveredCfReconciled: levCf,
      dscr: amort.annualDebtService > 0 ? noi / amort.annualDebtService : null,
      yieldOnCost: allIn > 0 ? noi / allIn : null,
      cashOnCash: equity > 0 ? opCf / equity : null,
    });
  }

  const levIrr = computeIrr(recStream);
  const levEm = recStream.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, equity);
  const unlevIrr = computeIrr(unlevStream);
  const unlevEm = unlevStream.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, allIn);

  return {
    id: `uploaded-${Date.now()}`,
    sourceLabel,
    title: propName,
    blindTitle: "Confidential Commercial Real Estate Opportunity",
    entityName: propName,
    blindEntityName: "Confidential Sponsor / Seller",
    market: address,
    blindMarket: "Midwest Commercial Corridor",
    asOfDate: new Date().toISOString().slice(0, 10),
    totalUnits: units,
    grossSqft: units * 800,
    netRentableSqft: units * 760,
    physicalOccupancyPct: 0.93,
    askingPrice: askPrice,
    siaTargetPrice: askPrice,
    closingCosts: askPrice * 0.02,
    day1Capex: 0,
    allInCost: allIn,
    ltv,
    loanPrincipal,
    sponsorEquity: equity,
    interestRate: rate,
    amortYears: 25,
    annualDebtService: amort.annualDebtService,
    holdYears: 10,
    exitCap,
    sellingCostPct: 0.03,
    floodInsuranceBudget: 0,
    taxRollbackSavingsAnnual: 0,
    delinquentUnitsCount: 0,
    delinquentTotalBalance: 0,
    delinquentTotalSf: 0,
    delinquencyUnlockedRentAnnual: 0,
    facilities: [
      {
        index: 1,
        name: propName,
        address,
        blindName: "Subject Asset 1",
        units,
        grossSqft: units * 800,
        nrsf: units * 760,
        sellerAsk: askPrice,
        siaTargetAllocation: askPrice,
        seller2026Noi: siaNoi,
        siaYr1Noi: siaNoi,
        siaYr2Noi: siaNoi * 1.04,
        siaYr3Noi: siaNoi * 1.08,
      },
    ],
    returnMatrix: [
      {
        metric: "Year 1 Cap Rate (SIA Run-Rate)",
        atAsk: `${((siaNoi / askPrice) * 100).toFixed(2)}%`,
        atTarget: `${((siaNoi / askPrice) * 100).toFixed(2)}%`,
        selfManaged: `${((siaNoi / askPrice) * 100).toFixed(2)}%`,
        hurdle: ">= 7.50%",
        verdict: siaNoi / askPrice >= 0.075 ? "Pass" : "Watch",
      },
      {
        metric: "Year 1 DSCR",
        atAsk: `${(siaNoi / Math.max(1, amort.annualDebtService)).toFixed(2)}x`,
        atTarget: `${(siaNoi / Math.max(1, amort.annualDebtService)).toFixed(2)}x`,
        selfManaged: `${(siaNoi / Math.max(1, amort.annualDebtService)).toFixed(2)}x`,
        hurdle: ">= 1.25x",
        verdict: siaNoi / Math.max(1, amort.annualDebtService) >= 1.25 ? "Pass" : "Watch",
      },
    ],
    forensicFindings: [
      {
        id: 1,
        title: "Uploaded Workbook Baseline",
        summary: `Parsed from ${sourceLabel}: ${units} units, Offer/Target Price $${Math.round(askPrice).toLocaleString()}, SIA Run-Rate NOI $${Math.round(siaNoi).toLocaleString()}.`,
        blindSummary: `Parsed confidential commercial asset: ${units} units, Basis $${Math.round(askPrice).toLocaleString()}, Run-Rate NOI $${Math.round(siaNoi).toLocaleString()}.`,
      },
    ],
    pnlRows: [
      {
        lineItem: "SIA Run-Rate NOI",
        category: "total",
        willowPark: siaNoi,
        ninthSt: null,
        sixthSt: null,
        twelfthSt: null,
        seller2026: siaNoi,
        siaYr1: siaNoi,
        siaYr2: siaNoi * 1.04,
        siaYr3: siaNoi * 1.08,
      },
    ],
    storableRecon: [],
    unitMix: [],
    regionalComps: [],
    dcfYears,
    dcfSummary: {
      unleveredIrr: unlevIrr,
      unleveredEm: unlevEm,
      leveredIrrRaw: levIrr,
      leveredEmRaw: levEm,
      leveredIrrReconciled: levIrr,
      leveredEmReconciled: levEm,
      selfManagedIrrRaw: levIrr,
      selfManagedEmRaw: levEm,
      selfManagedIrrReconciled: levIrr,
      selfManagedEmReconciled: levEm,
      loanPayoffAtExit: amort.endingBalance,
      yr10LeveredCfRaw: dcfYears[10].totalLeveredCfRaw,
      yr10LeveredCfReconciled: dcfYears[10].totalLeveredCfReconciled,
    },
    delinquencies: [],
    nonRevenueUnits: [],
    taxParcels: [],
    triCase: [
      {
        name: "BASE CASE (Uploaded Workbook)",
        weight: 1,
        purchasePrice: askPrice,
        yr2Noi: siaNoi * 1.04,
        exitCap,
        yr2Dscr: (siaNoi * 1.04) / Math.max(1, amort.annualDebtService),
        yr2Coc: (siaNoi * 1.04 - amort.annualDebtService) / Math.max(1, equity),
        irr10YrRaw: levIrr,
        irr10YrReconciled: levIrr,
        emRaw: levEm,
        emReconciled: levEm,
      },
    ],
    capRateMatrix: [],
  };
}

/** Parses an SIA CSV rent roll or P&L export into an OmDealPackage. */
export function parseSiaCsvText(csvText: string, fileName = "Uploaded_Deal.csv"): OmDealPackage {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error("CSV file must include a header row and at least one data row.");
  }

  const splitRow = (line: string) => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const rows = lines.slice(1).map(splitRow);

  const findCol = (exact: string[], partial: string[]) => {
    const exactIdx = headers.findIndex((h) => exact.includes(h));
    if (exactIdx >= 0) return exactIdx;
    return headers.findIndex((h) => partial.some((k) => h.includes(k)));
  };
  const rentCol = findCol(["monthlyrent", "rent", "monthly_rent", "inplacerent"], ["rent", "rate", "in-place", "monthly", "noi"]);
  const unitsCol = findCol(["units", "totalunits", "total_units", "unit_count"], ["total unit", "unit count", "units"]);
  const priceCol = findCol(["askingprice", "price", "ask", "basis"], ["price", "ask", "basis"]);

  let totalMonthlyRent = 0;
  let totalUnits = 0;
  let detectedPrice = 0;

  for (const r of rows) {
    let rowUnits = 1;
    if (unitsCol >= 0 && r[unitsCol]) {
      const u = Number(r[unitsCol].replace(/[,\s]/g, ""));
      if (Number.isFinite(u) && u > 0) {
        rowUnits = u;
        totalUnits += u;
      }
    }
    if (rentCol >= 0 && r[rentCol]) {
      const v = Number(r[rentCol].replace(/[$,\s]/g, ""));
      if (Number.isFinite(v)) {
        // If unitsCol is > 1 and rent looks like per-unit monthly rent (< $1,500), multiply by units.
        totalMonthlyRent += rowUnits > 1 && v < 1500 ? v * rowUnits : v;
      }
    }
    if (priceCol >= 0 && r[priceCol] && detectedPrice === 0) {
      const p = Number(r[priceCol].replace(/[$,\s]/g, ""));
      if (Number.isFinite(p) && p > 10_000) detectedPrice = p;
    }
  }

  if (totalUnits <= 0) totalUnits = rows.length;
  const annualEgi = totalMonthlyRent > 0 ? totalMonthlyRent * 12 : totalUnits * 1100;
  const estNoi = annualEgi * 0.65;
  const askingPrice = detectedPrice > 0 ? detectedPrice : Math.round((estNoi / 0.0825) / 1000) * 1000;
  const loanPrincipal = askingPrice * 0.75;
  const allInCost = askingPrice * 1.02;
  const equity = allInCost - loanPrincipal;
  const amort = loanAmortSummary(loanPrincipal, 0.0675, 25, 10);

  const dcfYears: OmDcfYear[] = [];
  const recStream: number[] = [-equity];
  const unlevStream: number[] = [-allInCost];
  for (let yr = 0; yr <= 10; yr++) {
    if (yr === 0) {
      dcfYears.push({
        year: 0,
        label: "Year 0 (Close)",
        gprEscalation: null,
        economicOcc: null,
        scheduledGrossRent: 0,
        vacancyAndBadDebt: 0,
        netRentalIncome: 0,
        ancillaryIncome: 0,
        tenantProtectionIncome: 0,
        egi: 0,
        totalOpex: 0,
        noi: 0,
        debtService: 0,
        leveredOpCf: 0,
        exitProceedsNet: -allInCost,
        loanPayoffRawWorkbook: loanPrincipal,
        totalUnleveredCf: -allInCost,
        totalLeveredCfRaw: -equity,
        totalLeveredCfReconciled: -equity,
        dscr: null,
        yieldOnCost: null,
        cashOnCash: null,
      });
      continue;
    }
    const g = Math.pow(1.03, yr - 1);
    const egi = annualEgi * g;
    const noi = estNoi * g;
    const opex = egi - noi;
    const opCf = noi - amort.annualDebtService;
    const exitProceeds = yr === 10 ? ((noi * 1.03) / 0.0825) * 0.97 : 0;
    const payoff = yr === 10 ? amort.endingBalance : 0;
    const levCf = opCf + exitProceeds - payoff;
    recStream.push(levCf);
    unlevStream.push(noi + exitProceeds);
    dcfYears.push({
      year: yr,
      label: `Year ${yr}`,
      gprEscalation: 0.03,
      economicOcc: 0.94,
      scheduledGrossRent: egi,
      vacancyAndBadDebt: 0,
      netRentalIncome: egi,
      ancillaryIncome: 0,
      tenantProtectionIncome: 0,
      egi,
      totalOpex: opex,
      noi,
      debtService: amort.annualDebtService,
      leveredOpCf: opCf,
      exitProceedsNet: exitProceeds,
      loanPayoffRawWorkbook: payoff,
      totalUnleveredCf: noi + exitProceeds,
      totalLeveredCfRaw: levCf,
      totalLeveredCfReconciled: levCf,
      dscr: amort.annualDebtService > 0 ? noi / amort.annualDebtService : null,
      yieldOnCost: allInCost > 0 ? noi / allInCost : null,
      cashOnCash: equity > 0 ? opCf / equity : null,
    });
  }

  const levIrr = computeIrr(recStream);
  const levEm = recStream.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, equity);

  return {
    id: `csv-${Date.now()}`,
    sourceLabel: `CSV Intake: ${fileName}`,
    title: fileName.replace(/\.csv$/i, "").replace(/[_-]+/g, " "),
    blindTitle: "Confidential Uploaded Commercial Portfolio",
    entityName: fileName.replace(/\.csv$/i, ""),
    blindEntityName: "Confidential Seller / Operator",
    market: "CSV Intake Dataset",
    blindMarket: "Midwest Commercial Market",
    asOfDate: new Date().toISOString().slice(0, 10),
    totalUnits,
    grossSqft: totalUnits * 200,
    netRentableSqft: totalUnits * 200,
    physicalOccupancyPct: 0.94,
    askingPrice,
    siaTargetPrice: askingPrice,
    closingCosts: askingPrice * 0.02,
    day1Capex: 0,
    allInCost,
    ltv: 0.75,
    loanPrincipal,
    sponsorEquity: equity,
    interestRate: 0.0675,
    amortYears: 25,
    annualDebtService: amort.annualDebtService,
    holdYears: 10,
    exitCap: 0.0825,
    sellingCostPct: 0.03,
    floodInsuranceBudget: 0,
    taxRollbackSavingsAnnual: 0,
    delinquentUnitsCount: 0,
    delinquentTotalBalance: 0,
    delinquentTotalSf: 0,
    delinquencyUnlockedRentAnnual: 0,
    facilities: [
      {
        index: 1,
        name: fileName.replace(/\.csv$/i, ""),
        address: "Uploaded CSV Schedule",
        blindName: "Facility A (CSV Intake)",
        units: totalUnits,
        grossSqft: totalUnits * 200,
        nrsf: totalUnits * 200,
        sellerAsk: askingPrice,
        siaTargetAllocation: askingPrice,
        seller2026Noi: estNoi,
        siaYr1Noi: estNoi,
        siaYr2Noi: estNoi * 1.03,
        siaYr3Noi: estNoi * 1.06,
      },
    ],
    returnMatrix: [
      {
        metric: "Implied Cap Rate",
        atAsk: `${((estNoi / askingPrice) * 100).toFixed(2)}%`,
        atTarget: `${((estNoi / askingPrice) * 100).toFixed(2)}%`,
        selfManaged: `${((estNoi / askingPrice) * 100).toFixed(2)}%`,
        hurdle: ">= 8.00%",
        verdict: "CSV Derived",
      },
    ],
    forensicFindings: [
      {
        id: 1,
        title: "CSV Schedule Parsed",
        summary: `Parsed ${rows.length} rows (${totalUnits} units) from ${fileName}. Estimated annual EGI $${Math.round(annualEgi).toLocaleString()}, estimated NOI $${Math.round(estNoi).toLocaleString()}.`,
        blindSummary: `Parsed ${rows.length} rows (${totalUnits} units). Estimated annual EGI $${Math.round(annualEgi).toLocaleString()}, estimated NOI $${Math.round(estNoi).toLocaleString()}.`,
      },
    ],
    pnlRows: [
      {
        lineItem: "Estimated Annual EGI (from CSV)",
        category: "income",
        willowPark: annualEgi,
        ninthSt: null,
        sixthSt: null,
        twelfthSt: null,
        seller2026: annualEgi,
        siaYr1: annualEgi,
        siaYr2: annualEgi * 1.03,
        siaYr3: annualEgi * 1.06,
      },
      {
        lineItem: "Estimated Run-Rate NOI (65% Margin)",
        category: "total",
        willowPark: estNoi,
        ninthSt: null,
        sixthSt: null,
        twelfthSt: null,
        seller2026: estNoi,
        siaYr1: estNoi,
        siaYr2: estNoi * 1.03,
        siaYr3: estNoi * 1.06,
      },
    ],
    storableRecon: [],
    unitMix: [],
    regionalComps: [],
    dcfYears,
    dcfSummary: {
      unleveredIrr: computeIrr(unlevStream),
      unleveredEm: unlevStream.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, allInCost),
      leveredIrrRaw: levIrr,
      leveredEmRaw: levEm,
      leveredIrrReconciled: levIrr,
      leveredEmReconciled: levEm,
      selfManagedIrrRaw: levIrr,
      selfManagedEmRaw: levEm,
      selfManagedIrrReconciled: levIrr,
      selfManagedEmReconciled: levEm,
      loanPayoffAtExit: amort.endingBalance,
      yr10LeveredCfRaw: dcfYears[10].totalLeveredCfRaw,
      yr10LeveredCfReconciled: dcfYears[10].totalLeveredCfReconciled,
    },
    delinquencies: [],
    nonRevenueUnits: [],
    taxParcels: [],
    triCase: [],
    capRateMatrix: [],
  };
}

export type GatedOmView = {
  audience: OmAudienceMode;
  gates: OmGateSettings;
  displayTitle: string;
  displayEntity: string;
  displayMarket: string;
  audienceSubtitle: string;
  headlineBasisLabel: string;
  headlineBasisValue: number;
  secondaryBasisLabel: string;
  secondaryBasisValue: number;
  hideBuyerCeilings: boolean;
  yr10LeveredCf: number;
  leveredIrr: number;
  leveredEm: number;
  selfManagedIrr: number;
  selfManagedEm: number;
  hasLoanSignDiscrepancy: boolean;
  loanPayoffAtExit: number;
  preNdaEmailText: string;
  postNdaCoverNote: string;
};

export function buildGatedOmView(
  deal: OmDealPackage,
  gates: OmGateSettings,
  audience: OmAudienceMode,
): GatedOmView {
  const displayTitle = gates.blindTeaser ? deal.blindTitle : deal.title;
  const displayEntity = gates.blindTeaser ? deal.blindEntityName : deal.entityName;
  const displayMarket = gates.blindTeaser ? deal.blindMarket : deal.market;

  const yr10LeveredCf = gates.reconcileLoanPayoff
    ? deal.dcfSummary.yr10LeveredCfReconciled
    : deal.dcfSummary.yr10LeveredCfRaw;
  const leveredIrr = gates.reconcileLoanPayoff
    ? deal.dcfSummary.leveredIrrReconciled
    : deal.dcfSummary.leveredIrrRaw;
  const leveredEm = gates.reconcileLoanPayoff
    ? deal.dcfSummary.leveredEmReconciled
    : deal.dcfSummary.leveredEmRaw;
  const selfManagedIrr = gates.reconcileLoanPayoff
    ? deal.dcfSummary.selfManagedIrrReconciled
    : deal.dcfSummary.selfManagedIrrRaw;
  const selfManagedEm = gates.reconcileLoanPayoff
    ? deal.dcfSummary.selfManagedEmReconciled
    : deal.dcfSummary.selfManagedEmRaw;

  const hasLoanSignDiscrepancy =
    Math.abs(deal.dcfSummary.yr10LeveredCfRaw - deal.dcfSummary.yr10LeveredCfReconciled) > 100;

  let audienceSubtitle = "LP / Co-GP Capital-Raise Offering Memorandum";
  let headlineBasisLabel = "SIA Target Acquisition Basis";
  let headlineBasisValue = deal.siaTargetPrice;
  let secondaryBasisLabel = "All-In Capitalized Cost / Sponsor Equity";
  let secondaryBasisValue = deal.allInCost;
  const hideBuyerCeilings = audience === "sell_side";

  if (audience === "sell_side") {
    audienceSubtitle = "Sell-Side Listing Marketing Offering Memorandum";
    headlineBasisLabel = "Portfolio Offering / Asking Price";
    headlineBasisValue = deal.askingPrice;
    secondaryBasisLabel = "Physical Occupancy / Storable Cash Verified";
    secondaryBasisValue = deal.physicalOccupancyPct;
  } else if (audience === "lender_debt") {
    audienceSubtitle = "Lender / Credit Committee Financing Package";
    headlineBasisLabel = `Senior Loan Request (${Math.round(deal.ltv * 100)}% LTV)`;
    headlineBasisValue = deal.loanPrincipal;
    secondaryBasisLabel = "Yr 1 -> Yr 2 Institutional DSCR";
    secondaryBasisValue = deal.dcfYears[1]?.dscr ?? 1.43;
  }

  const fmtUsd0 = (n: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

  const yr1Noi = deal.facilities.reduce((a, f) => a + f.siaYr1Noi, 0);
  const yr2Noi = deal.facilities.reduce((a, f) => a + f.siaYr2Noi, 0);

  const preNdaEmailText = `Subject: Off-Market Self-Storage Opportunity — ${deal.blindTitle} (${deal.totalUnits} Units | ${deal.grossSqft.toLocaleString()} Gross SF)

Confidential Pre-NDA Summary:
• Market: ${deal.blindMarket}
• Scale: ${deal.totalUnits} Units across ${deal.facilities.length} non-contiguous drive-up & walk-in facilities (${deal.grossSqft.toLocaleString()} Assessor SF / ${deal.netRentableSqft.toLocaleString()} NRSF)
• Physical Occupancy: ${(deal.physicalOccupancyPct * 100).toFixed(1)}% occupied (100% Storable Easy software & bank-deposit verified)
• Basis / Positioning: ${audience === "sell_side" ? `Offered at ${fmtUsd0(deal.askingPrice)} ($${Math.round(deal.askingPrice / Math.max(1, deal.totalUnits)).toLocaleString()}/unit)` : `Targeted at ${fmtUsd0(deal.siaTargetPrice)} (${fmtUsd0(deal.allInCost)} all-in / ${fmtUsd0(deal.sponsorEquity)} equity)`}
• Immediate Catalysts: Day-1 7% state sales tax passthrough, Iowa Code Ch. 578A delinquency remediation ($${Math.round(deal.delinquencyUnlockedRentAnnual).toLocaleString()}/yr unlock), ECRI to market street rates, and 4x $150k non-contiguous Iowa commercial tax rollback shield ($${deal.taxRollbackSavingsAnnual.toLocaleString()}/yr savings).

Reply "NDA" to receive the full redacted Offering Memorandum, facility-by-facility T12 bridge, and 10-year DCF model.

Prepared via Select Intelligence Analytics (SIA) — Informational underwriting software only; not investment or brokerage advice.`;

  const postNdaCoverNote = `Subject: Post-NDA Package — ${displayTitle} (${displayMarket})

Attached is the ${audienceSubtitle} prepared on Select Intelligence Analytics (SIA) (PAIO F01–F36-B).

Key Highlights:
• Portfolio: ${displayEntity} — ${deal.totalUnits} units, ${deal.grossSqft.toLocaleString()} Gross SF across ${deal.facilities.length} sites (${(deal.physicalOccupancyPct * 100).toFixed(1)}% occupied)
• ${headlineBasisLabel}: ${fmtUsd0(headlineBasisValue)}
• Normalized Year 1 -> Year 2 Stabilized NOI: ${fmtUsd0(yr1Noi)} -> ${fmtUsd0(yr2Noi)}
• 10-Year Reconciled Levered IRR / EM: ${(leveredIrr * 100).toFixed(2)}% IRR / ${leveredEm.toFixed(2)}x Equity Multiple (${gates.reconcileLoanPayoff ? "Loan payoff deducted cleanly at Yr 10" : "Raw workbook view"})
• Privacy & Forensic Gates: Tenant PII ${gates.redactTenantPii ? "REDACTED (Tenant 01–14)" : "UNREDACTED"} | Pre-NDA Blind Mode ${gates.blindTeaser ? "ON" : "OFF"}

Mandatory Disclaimer: Select Intelligence Analytics (SIA) provides informational underwriting software only and is not a registered investment adviser, broker-dealer, appraiser, or law firm. Independently verify all records prior to closing.`;

  return {
    audience,
    gates,
    displayTitle,
    displayEntity,
    displayMarket,
    audienceSubtitle,
    headlineBasisLabel,
    headlineBasisValue,
    secondaryBasisLabel,
    secondaryBasisValue,
    hideBuyerCeilings,
    yr10LeveredCf,
    leveredIrr,
    leveredEm,
    selfManagedIrr,
    selfManagedEm,
    hasLoanSignDiscrepancy,
    loanPayoffAtExit: deal.dcfSummary.loanPayoffAtExit,
    preNdaEmailText,
    postNdaCoverNote,
  };
}
