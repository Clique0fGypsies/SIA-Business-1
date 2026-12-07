export type OmAudienceMode = "lp_raise" | "sell_side" | "lender_debt";

export type OmGateSettings = {
  /** Default ON: redacts individual tenant names in delinquency ledger. */
  redactTenantPii: boolean;
  /** Default ON: reconciles Year 10 senior loan payoff sign (-$483,101.97 instead of +$483,101.97). */
  reconcileLoanPayoff: boolean;
  /** Default OFF: anonymizes street addresses, entity name, and seller identity for pre-NDA blasts. */
  blindTeaser: boolean;
};

export type OmFacility = {
  index: number;
  name: string;
  address: string;
  blindName: string;
  units: number;
  grossSqft: number;
  nrsf: number;
  sellerAsk: number;
  siaTargetAllocation: number;
  seller2026Noi: number;
  siaYr1Noi: number;
  siaYr2Noi: number;
  siaYr3Noi: number;
};

export type OmReturnRow = {
  metric: string;
  atAsk: string;
  atTarget: string;
  selfManaged: string;
  hurdle: string;
  verdict: string;
};

export type OmForensicFinding = {
  id: number;
  title: string;
  summary: string;
  blindSummary: string;
};

export type OmPnlRow = {
  lineItem: string;
  category: "header" | "income" | "expense" | "total" | "ratio";
  willowPark: number | null;
  ninthSt: number | null;
  sixthSt: number | null;
  twelfthSt: number | null;
  seller2026: number | null;
  siaYr1: number | null;
  siaYr2: number | null;
  siaYr3: number | null;
};

export type OmStorableReconRow = {
  account: string;
  blindAccount: string;
  cashCheck: number;
  electronicAch: number;
  ytd10MoTotal: number;
  annualizedRunRate: number;
  seller2026Est: number;
  variance: number;
  lateFees: number;
  tenantProtection: number;
  manualShare: number;
  conclusion: string;
};

export type OmUnitMixRow = {
  facility: string;
  unitGroup: string;
  unitType: string;
  unitSizeSqft: number;
  totalUnits: number;
  occupiedUnits: number;
  vacantUnits: number;
  occPct: number;
  totalNrsf: number;
  inPlaceAvgRent: number;
  stdRate: number;
  siaTargetRate: number;
  monthlyInPlace: number;
  monthlyStdGpr: number;
  isSubtotal?: boolean;
};

export type OmRegionalComp = {
  facility: string;
  location: string;
  rate5x10: number;
  rate8x20: number;
  rate10x20: number;
  rate10x24: number;
  rate11x30: number;
  rateOutdoor: number;
};

export type OmDcfYear = {
  year: number;
  label: string;
  gprEscalation: number | null;
  economicOcc: number | null;
  scheduledGrossRent: number;
  vacancyAndBadDebt: number;
  netRentalIncome: number;
  ancillaryIncome: number;
  tenantProtectionIncome: number;
  egi: number;
  totalOpex: number;
  noi: number;
  debtService: number;
  leveredOpCf: number;
  exitProceedsNet: number;
  loanPayoffRawWorkbook: number;
  totalUnleveredCf: number;
  totalLeveredCfRaw: number;
  totalLeveredCfReconciled: number;
  dscr: number | null;
  yieldOnCost: number | null;
  cashOnCash: number | null;
};

export type OmDelinquencyRow = {
  index: number;
  facility: string;
  blindFacility: string;
  unitNumber: string;
  unitSize: string;
  nrsf: number;
  rawTenantName: string;
  redactedTenantLabel: string;
  contractRate: number;
  stdRate: number;
  paidThrough: string;
  pastDueBalance: number;
  remedy: string;
};

export type OmNonRevenueRow = {
  facility: string;
  blindFacility: string;
  unitNumber: string;
  unitSize: string;
  nrsf: number;
  rawStatusLabel: string;
  redactedStatusLabel: string;
  currentRate: number;
  stdRate: number;
  notes: string;
  remedy: string;
};

export type OmTaxParcel = {
  propertyName: string;
  blindName: string;
  parcelId: string;
  assessed2024: number;
  assessed2025: number;
  yoySurgePct: number;
  tier1RollbackCap: number;
  tier2Excess: number;
  netTaxable2025: number;
  taxPlusDrainage: number;
  femaFloodZone: string;
  siaDovTarget: number;
};

export type OmTriCaseScenario = {
  name: string;
  weight: number;
  purchasePrice: number;
  yr2Noi: number;
  exitCap: number;
  yr2Dscr: number;
  yr2Coc: number;
  irr10YrRaw: number;
  irr10YrReconciled: number;
  emRaw: number;
  emReconciled: number;
};

export type OmCapRateRow = {
  capRate: number;
  willowYr1: number;
  willowYr2: number;
  ninthYr2: number;
  sixthYr2: number;
  twelfthYr2: number;
  threePropCore: number;
  fourPropYr1: number;
  fourPropYr2: number;
};

export type OmDealPackage = {
  id: string;
  sourceLabel: string;
  title: string;
  blindTitle: string;
  entityName: string;
  blindEntityName: string;
  market: string;
  blindMarket: string;
  asOfDate: string;
  totalUnits: number;
  grossSqft: number;
  netRentableSqft: number;
  physicalOccupancyPct: number;
  askingPrice: number;
  siaTargetPrice: number;
  closingCosts: number;
  day1Capex: number;
  allInCost: number;
  ltv: number;
  loanPrincipal: number;
  sponsorEquity: number;
  interestRate: number;
  amortYears: number;
  annualDebtService: number;
  holdYears: number;
  exitCap: number;
  sellingCostPct: number;
  floodInsuranceBudget: number;
  taxRollbackSavingsAnnual: number;
  delinquentUnitsCount: number;
  delinquentTotalBalance: number;
  delinquentTotalSf: number;
  delinquencyUnlockedRentAnnual: number;
  facilities: OmFacility[];
  returnMatrix: OmReturnRow[];
  forensicFindings: OmForensicFinding[];
  pnlRows: OmPnlRow[];
  storableRecon: OmStorableReconRow[];
  unitMix: OmUnitMixRow[];
  regionalComps: OmRegionalComp[];
  dcfYears: OmDcfYear[];
  dcfSummary: {
    unleveredIrr: number;
    unleveredEm: number;
    leveredIrrRaw: number;
    leveredEmRaw: number;
    leveredIrrReconciled: number;
    leveredEmReconciled: number;
    selfManagedIrrRaw: number;
    selfManagedEmRaw: number;
    selfManagedIrrReconciled: number;
    selfManagedEmReconciled: number;
    loanPayoffAtExit: number;
    yr10LeveredCfRaw: number;
    yr10LeveredCfReconciled: number;
  };
  delinquencies: OmDelinquencyRow[];
  nonRevenueUnits: OmNonRevenueRow[];
  taxParcels: OmTaxParcel[];
  triCase: OmTriCaseScenario[];
  capRateMatrix: OmCapRateRow[];
  narrativeOverrides?: {
    customThesis?: string;
    contactName?: string;
    contactEmail?: string;
    contactPhone?: string;
    customHighlight?: string;
  };
};
