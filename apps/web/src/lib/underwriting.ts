/**
 * Pure underwriting math for the /screener What-If sandbox.
 * Everything here is deterministic and runs in the browser. It is an
 * ILLUSTRATIVE sensitivity tool, not a valuation or lending decision.
 */

export type WhatIfInputs = {
  offerPrice: number;
  /** Annual interest rate as a decimal, e.g. 0.0675 */
  interestRate: number;
  /** Exit cap rate as a decimal, e.g. 0.065 */
  exitCap: number;
  /** Extra vacancy / expense haircut as a decimal share of EGI, e.g. 0.03 */
  haircut: number;
};

export type DebtAssumptions = {
  ltv: number;
  amortYears: number;
  closingCostPct: number;
  targetDscr: number;
};

export const DEFAULT_DEBT: DebtAssumptions = {
  ltv: 0.65,
  amortYears: 30,
  closingCostPct: 0.02,
  targetDscr: 1.25,
};

/** Annual mortgage constant (debt service / loan) for a fully amortizing loan. */
export function mortgageConstant(rate: number, amortYears: number): number {
  const n = amortYears * 12;
  if (rate <= 0) return 1 / amortYears;
  const r = rate / 12;
  const pmt = (r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  return pmt * 12;
}

export type WhatIfResult = {
  adjustedNoi: number;
  loan: number;
  equity: number;
  annualDebtService: number;
  dscr: number;
  cashOnCash: number;
  debtYield: number;
  entryCap: number;
  exitValue: number;
  /** Illustrative price per unit. */
  pricePerUnit: number;
};

export function runWhatIf(
  baseNoi: number,
  egi: number,
  units: number,
  inputs: WhatIfInputs,
  debt: DebtAssumptions = DEFAULT_DEBT,
): WhatIfResult {
  const adjustedNoi = baseNoi - inputs.haircut * egi;
  const loan = inputs.offerPrice * debt.ltv;
  const equity = inputs.offerPrice * (1 - debt.ltv) + inputs.offerPrice * debt.closingCostPct;
  const annualDebtService = loan * mortgageConstant(inputs.interestRate, debt.amortYears);
  const dscr = annualDebtService > 0 ? adjustedNoi / annualDebtService : 0;
  const cashOnCash = equity > 0 ? (adjustedNoi - annualDebtService) / equity : 0;
  const debtYield = loan > 0 ? adjustedNoi / loan : 0;
  const entryCap = inputs.offerPrice > 0 ? adjustedNoi / inputs.offerPrice : 0;
  const exitValue = inputs.exitCap > 0 ? adjustedNoi / inputs.exitCap : 0;
  return {
    adjustedNoi,
    loan,
    equity,
    annualDebtService,
    dscr,
    cashOnCash,
    debtYield,
    entryCap,
    exitValue,
    pricePerUnit: units > 0 ? inputs.offerPrice / units : 0,
  };
}

export type PriceBand = { key: "opening" | "target" | "ceiling"; label: string; price: number; basis: string };

/**
 * Three-band price guidance (ILLUSTRATIVE):
 *  - Opening bid: NOI capitalised at exit cap + 100 bps
 *  - Target: NOI capitalised at exit cap + 25 bps
 *  - Walk-away ceiling: lesser of NOI / exit cap and the price at which DSCR falls to target DSCR
 * Bands are forced into non-decreasing order.
 */
export function priceGuidance(adjustedNoi: number, inputs: WhatIfInputs, debt: DebtAssumptions = DEFAULT_DEBT): PriceBand[] {
  const constant = mortgageConstant(inputs.interestRate, debt.amortYears);
  const dscrPrice = constant > 0 ? adjustedNoi / (debt.targetDscr * constant * debt.ltv) : 0;
  const capPrice = inputs.exitCap > 0 ? adjustedNoi / inputs.exitCap : 0;
  const opening = inputs.exitCap + 0.01 > 0 ? adjustedNoi / (inputs.exitCap + 0.01) : 0;
  const target = adjustedNoi / (inputs.exitCap + 0.0025);
  const ceilingRaw = Math.min(capPrice, dscrPrice);
  const t = Math.min(target, ceilingRaw);
  const o = Math.min(opening, t);
  return [
    { key: "opening", label: "Opening bid", price: o, basis: "NOI at exit cap + 100 bps" },
    { key: "target", label: "Target", price: t, basis: "NOI at exit cap + 25 bps" },
    {
      key: "ceiling",
      label: "Walk-away ceiling",
      price: ceilingRaw,
      basis: `Lesser of NOI at exit cap and DSCR ${debt.targetDscr.toFixed(2)}x price`,
    },
  ];
}

export type DscrStatus = { label: "PASS" | "WATCH" | "FAIL"; glyph: string };

export function dscrStatus(dscr: number): DscrStatus {
  if (dscr >= 1.25) return { label: "PASS", glyph: "\u2714" };
  if (dscr >= 1.1) return { label: "WATCH", glyph: "\u25B2" };
  return { label: "FAIL", glyph: "\u2716" };
}

export function debtYieldStatus(dy: number): DscrStatus {
  if (dy >= 0.09) return { label: "PASS", glyph: "\u2714" };
  if (dy >= 0.075) return { label: "WATCH", glyph: "\u25B2" };
  return { label: "FAIL", glyph: "\u2716" };
}

export function cocStatus(coc: number): DscrStatus {
  if (coc >= 0.06) return { label: "PASS", glyph: "\u2714" };
  if (coc >= 0.03) return { label: "WATCH", glyph: "\u25B2" };
  return { label: "FAIL", glyph: "\u2716" };
}
