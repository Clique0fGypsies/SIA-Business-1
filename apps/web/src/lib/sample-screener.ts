/**
 * SAMPLE / MOCK DATA ONLY for /screener.
 * Fictional property and offering memorandum numbers used to demonstrate the
 * PAIO F01-F36-B Forensic Screener until the forensic-engine backend is wired.
 */

export type EpistemicTag = "VERIFIED" | "PRO FORMA" | "DD GATE";

export type BridgeRow = {
  id: string;
  lineItem: string;
  category: "income" | "expense" | "noi";
  verifiedActual: number | null;
  siaRunRate: number;
  brokerProForma: number;
  tag: EpistemicTag;
  citation: string;
  note: string;
};

export type RentRollUnitMix = {
  unitType: string;
  units: number;
  avgSqft: number;
  inPlaceRent: number;
  brokerMarketRent: number;
  siaCompRent: number;
  tag: EpistemicTag;
  citation: string;
};

export type ScorecardComponent = {
  code: string;
  label: string;
  score: number;
  maxScore: number;
  tag: EpistemicTag;
  citation: string;
  finding: string;
};

export type KillSwitchQuestion = {
  id: string;
  topic: string;
  question: string;
  redFlagAnswer: string;
  citation: string;
};

export type SampleDeal = {
  id: string;
  propertyName: string;
  address: string;
  market: string;
  propertyType: string;
  units: number;
  yearBuilt: number;
  askingPrice: number;
  f21Score: number;
  f21Verdict: "PROCEED WITH HAIRCUT" | "PASS" | "ADVANCE";
  defaultInterestRate: number;
  defaultExitCap: number;
  defaultHaircut: number;
  egiRunRate: number;
  noiRunRate: number;
  bridge: BridgeRow[];
  rentRoll: RentRollUnitMix[];
  scorecard: ScorecardComponent[];
  killSwitchQuestions: KillSwitchQuestion[];
  brokerReplyDraft: string;
  audioBriefScript: string;
};

export const SAMPLE_DEAL: SampleDeal = {
  id: "SMP-DEAL-01",
  propertyName: "Sample Maple Creek Apartments",
  address: "3300 Sample Maple St, Omaha, NE",
  market: "Douglas County, NE (Omaha)",
  propertyType: "Multifamily (Class B-)",
  units: 84,
  yearBuilt: 1986,
  askingPrice: 7_200_000,
  f21Score: 68,
  f21Verdict: "PROCEED WITH HAIRCUT",
  defaultInterestRate: 0.0675,
  defaultExitCap: 0.065,
  defaultHaircut: 0.02,
  egiRunRate: 1_012_400,
  noiRunRate: 518_600,
  bridge: [
    {
      id: "gpr",
      lineItem: "Gross Potential Rent (GPR)",
      category: "income",
      verifiedActual: 1_048_200,
      siaRunRate: 1_068_000,
      brokerProForma: 1_194_000,
      tag: "VERIFIED",
      citation: "[OM.pdf, p. 14; RentRoll_Nov.xlsx]",
      note: "Broker assumes $145/mo immediate mark-to-market across all 84 units without renovation downtime.",
    },
    {
      id: "vac",
      lineItem: "Vacancy, Loss-to-Lease & Bad Debt",
      category: "income",
      verifiedActual: -98_400,
      siaRunRate: -96_120,
      brokerProForma: -59_700,
      tag: "DD GATE",
      citation: "[OM.pdf, p. 15; T12_Actuals.xlsx]",
      note: "Trailing 12-month economic vacancy was 9.4%; Broker models 5.0% flat.",
    },
    {
      id: "other",
      lineItem: "RUBS & Ancillary Income",
      category: "income",
      verifiedActual: 38_100,
      siaRunRate: 40_520,
      brokerProForma: 62_400,
      tag: "PRO FORMA",
      citation: "[OM.pdf, p. 16]",
      note: "Broker adds unimplemented $25/mo tech package not supported by current leases.",
    },
    {
      id: "egi",
      lineItem: "Effective Gross Income (EGI)",
      category: "income",
      verifiedActual: 987_900,
      siaRunRate: 1_012_400,
      brokerProForma: 1_196_700,
      tag: "VERIFIED",
      citation: "[T12_Actuals.xlsx, Tab 1]",
      note: "SIA Run-Rate sits 15.4% below Broker Pro Forma EGI.",
    },
    {
      id: "tax",
      lineItem: "Real Estate Taxes (Post-Sale Reassessment)",
      category: "expense",
      verifiedActual: -102_500,
      siaRunRate: -129_600,
      brokerProForma: -105_500,
      tag: "DD GATE",
      citation: "[Douglas County Assessor; OM.pdf, p. 18]",
      note: "Broker trends historical tax by 3% instead of modeling reassessment to sale price.",
    },
    {
      id: "ins",
      lineItem: "Property & Liability Insurance",
      category: "expense",
      verifiedActual: -74_200,
      siaRunRate: -88_200,
      brokerProForma: -68_000,
      tag: "DD GATE",
      citation: "[OM.pdf, p. 18; SIA Midwest Bench]",
      note: "Midwest hail/wind renewal quotes are running $1,050/unit vs. Broker $810/unit.",
    },
    {
      id: "ops",
      lineItem: "Payroll, R&M, Utilities, Admin & Mgmt (5%)",
      category: "expense",
      verifiedActual: -271_400,
      siaRunRate: -250_800,
      brokerProForma: -232_100,
      tag: "VERIFIED",
      citation: "[T12_Actuals.xlsx, L14-L42]",
      note: "SIA normalizes one-time boiler repair ($22k) out of R&M and holds 5.0% management.",
    },
    {
      id: "res",
      lineItem: "Replacement Reserves ($300/unit)",
      category: "expense",
      verifiedActual: null,
      siaRunRate: -25_200,
      brokerProForma: 0,
      tag: "PRO FORMA",
      citation: "[OM.pdf, p. 18 (omitted)]",
      note: "Broker omits below-the-line reserves required by agency/bank lenders.",
    },
    {
      id: "noi",
      lineItem: "Net Operating Income (NOI)",
      category: "noi",
      verifiedActual: 539_800,
      siaRunRate: 518_600,
      brokerProForma: 791_100,
      tag: "VERIFIED",
      citation: "[PAIO F21 Synthesis]",
      note: "SIA Run-Rate NOI is $272,500 (-34.4%) below Broker Pro Forma NOI.",
    },
  ],
  rentRoll: [
    { unitType: "1 BR / 1 BA", units: 36, avgSqft: 680, inPlaceRent: 915, brokerMarketRent: 1050, siaCompRent: 965, tag: "VERIFIED", citation: "[RentRoll_Nov.xlsx, R4-R39]" },
    { unitType: "2 BR / 1 BA", units: 32, avgSqft: 860, inPlaceRent: 1085, brokerMarketRent: 1235, siaCompRent: 1130, tag: "VERIFIED", citation: "[RentRoll_Nov.xlsx, R40-R71]" },
    { unitType: "2 BR / 2 BA", units: 16, avgSqft: 980, inPlaceRent: 1190, brokerMarketRent: 1360, siaCompRent: 1245, tag: "PRO FORMA", citation: "[OM.pdf, p. 14]" },
  ],
  scorecard: [
    { code: "F04", label: "Rent Roll & Lease Integrity", score: 17, maxScore: 20, tag: "VERIFIED", citation: "[RentRoll_Nov.xlsx]", finding: "81 of 84 units occupied; 6 month-to-month leases and 4 delinquencies > 30 days." },
    { code: "F11", label: "Expense & Tax Reset Audit", score: 11, maxScore: 20, tag: "DD GATE", citation: "[OM.pdf, p. 18]", finding: "Tax reassessment (+$27k/yr) and insurance renewal (+$14k/yr) omitted from Broker Pro Forma." },
    { code: "F17", label: "CapEx & Physical Risk", score: 12, maxScore: 20, tag: "DD GATE", citation: "[OM.pdf, p. 9; Permit #26-411]", finding: "$410k roof permit filed recently; confirm lien waiver and whether HVAC units are original 1986." },
    { code: "F21", label: "Epistemic Evidence Quality", score: 14, maxScore: 20, tag: "VERIFIED", citation: "[T12_Actuals.xlsx]", finding: "Trailing 12-month actuals reconcile to bank deposits within 1.2%; pro forma uplift is unsubstantiated." },
    { code: "F32", label: "Debt & Refi Stress Resilience", score: 14, maxScore: 20, tag: "PRO FORMA", citation: "[PAIO Debt Stress]", finding: "At $7.20M asking price, SIA Run-Rate DSCR drops to 1.07x; deal clears 1.25x DSCR only below $6.18M." },
  ],
  killSwitchQuestions: [
    {
      id: "ks1",
      topic: "Tax Reassessment & Appeal History",
      question: "Has the seller appealed the latest county valuation, and are current tax bills paid in full including 2nd-half installments?",
      redFlagAnswer: "Pending appeal not disclosed or unpaid taxes requiring escrow holdback.",
      citation: "[OM.pdf, p. 18]",
    },
    {
      id: "ks2",
      topic: "Roof Permit & Lien Waivers",
      question: "Was the $410k roof/envelope permit completed, inspected, and paid in full with unconditional final lien waivers?",
      redFlagAnswer: "Work is still open, partially paid, or funded by an assessment/insurance claim with open deductible.",
      citation: "[Permit #26-411]",
    },
    {
      id: "ks3",
      topic: "Insurance Loss Runs (5-Year)",
      question: "Can we see 5-year loss runs and the current master policy declarations page showing hail/wind deductible?",
      redFlagAnswer: "2%–5% wind/hail deductible or prior hail claim pushing renewal above $1,200/unit.",
      citation: "[OM.pdf, p. 18]",
    },
    {
      id: "ks4",
      topic: "Bad Debt & Concessions in T12",
      question: "How much of the 9.4% trailing economic vacancy is uncollected rent vs. physical vacant units?",
      redFlagAnswer: "More than 3% bad debt indicating weak tenant screening or eviction backlog.",
      citation: "[T12_Actuals.xlsx]",
    },
    {
      id: "ks5",
      topic: "Existing Loan Prepayment / Assumption",
      question: "With the current conduit loan maturing in 7 months, is the seller open to a 45-day close with a price adjustment tied to actual NOI?",
      redFlagAnswer: "Seller is anchored to Broker Pro Forma 11% cap narrative and refuses actual-NOI underwriting.",
      citation: "[ABS-EE Watchlist]",
    },
  ],
  brokerReplyDraft: `Hi [Broker Name],

Thanks for sending over the package on Sample Maple Creek Apartments (84 units). We completed an initial forensic pass on the T12 actuals and November rent roll.

Before we submit an LOI, we need to reconcile four items where the offering pro forma diverges from trailing actuals:
1. Economic vacancy: T12 actuals reflect 9.4% vacancy/bad debt vs. 5.0% modeled [OM.pdf, p. 15; T12_Actuals.xlsx]. Can you share the trailing 90-day delinquency ledger?
2. Real estate taxes & insurance: The pro forma trends historical taxes by 3% and budgets $810/unit insurance [OM.pdf, p. 18]. Please send the latest tax bill, 5-year loss runs, and current policy declarations page.
3. Ancillary/RUBS uplift: The $25/mo tech fee is not in current leases [OM.pdf, p. 16]. Is any portion currently billed?
4. Roof permit (#26-411): Please confirm completion, final inspection sign-off, and unconditional lien waivers.

Underwriting on verified run-rate NOI ($518.6K) with realistic tax/insurance resets and 6.75% debt, our value range sits meaningfully below the $7.20M guidance. If the seller is open to trading on verified actuals for a clean 45-day close, let's get 10 minutes on the phone today.

Best,
[Your Name]`,
  audioBriefScript:
    "Select Intelligence Analytics 60-second deal brief for Sample Maple Creek Apartments, 84 units in Omaha, Nebraska. This is sample demonstration data. The F21 forensic score is 68 out of 100, verdict: proceed with haircut. Broker pro forma claims 791 thousand dollars in NOI, but verified trailing actuals plus post-sale tax and insurance resets bring SIA run-rate NOI to 518 thousand 600 dollars — a 34 percent haircut. At the 7.2 million dollar asking price and 6.75 percent debt, debt service coverage is 1.07x, which fails lender minimums. To clear a 1.25x DSCR, the walk-away ceiling is roughly 6.18 million dollars. Priority due diligence gates before submitting an offer: verify 5-year insurance loss runs, confirm unconditional lien waivers on the 410 thousand dollar roof permit, and pull the 90-day delinquency ledger.",
};
