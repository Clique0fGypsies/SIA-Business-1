import type { EpistemicTag } from "./sample-screener.ts";
import type { OmDealPackage } from "./om-types.ts";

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

export type PublicRecordEnrichment = {
  enrichedAtUtc: string;
  census: {
    matched: boolean;
    matchedAddress?: string;
    countyFips?: string;
    state?: string;
    county?: string;
    tract?: string;
    lat?: number;
    lng?: number;
    note: string;
  };
  fema: {
    checked: boolean;
    floodZone?: string;
    inSfha?: boolean;
    note: string;
  };
  macro: {
    source: string;
    ust10yPct: number;
    ust5yPct: number;
    sofrPct: number;
    liveFetched: boolean;
  };
  corpusBenchmark?: {
    assetClass: string;
    marketCapRatePct: number;
    mgmtFeePct: number;
    opexFloorPct: number;
    opexCeilingPct: number;
    basis: string;
  };
};

export type ScreenerDeal = {
  id: string;
  sourceType: "sample" | "pdf" | "xlsx" | "csv" | "txt" | "manual" | "handoff" | "pipeline";
  sourceLabel: string;
  extractionMethod: string;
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
  enrichment?: PublicRecordEnrichment;
  fieldNotes?: string;
  sourceSignalId?: string;
  omPackage?: OmDealPackage;
};

export type SavedDealWorkspace = {
  id: string;
  title: string;
  address: string;
  assetClass: string;
  units: number;
  askingPrice: number;
  offerPrice: number;
  screenerDeal: ScreenerDeal;
  omPackage?: OmDealPackage;
  fieldNotes?: string;
  sourceSignalId?: string;
  updatedAt: string;
};
