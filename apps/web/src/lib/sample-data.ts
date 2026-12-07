/**
 * SAMPLE / MOCK DATA ONLY.
 * Every record below is fictional and exists so the UI can be exercised before the
 * signal-sync backend lands. It MUST always be rendered next to a "SAMPLE DATA" label.
 * Addresses, owners and prices are invented; coordinates are jittered around real city centres.
 */

export const SAMPLE_AS_OF_LABEL = "Dec 6, 2026 05:10 CT (sample clock)";

export type CountyId = "douglas-ne" | "sarpy-ne" | "lancaster-ne" | "pottawattamie-ia" | "polk-ia" | "minnehaha-sd";

export type FreshnessStatus = "FRESH" | "LAGGING" | "NO PUBLIC FEED" | "DEGRADED";

export type CountySync = {
  id: CountyId;
  name: string;
  market: string;
  status: FreshnessStatus;
  lastPollLabel: string;
  /** Hours since last successful poll in the sample clock. null = never polled. */
  pollAgeHours: number | null;
  /** Typical days between deed date and public recording/publication for this feed. */
  recordingLagDays: string;
  note: string;
};

export const COUNTY_SYNC: CountySync[] = [
  {
    id: "douglas-ne",
    name: "Douglas, NE",
    market: "Omaha",
    status: "FRESH",
    lastPollLabel: "Dec 6, 04:55 CT",
    pollAgeHours: 0.25,
    recordingLagDays: "2\u20135 days",
    note: "SALE_DATE delta poll. Deed-to-publication lag applies.",
  },
  {
    id: "sarpy-ne",
    name: "Sarpy, NE",
    market: "Omaha metro",
    status: "FRESH",
    lastPollLabel: "Dec 6, 04:58 CT",
    pollAgeHours: 0.2,
    recordingLagDays: "3\u20137 days",
    note: "LAST_MODIFIED delta poll.",
  },
  {
    id: "lancaster-ne",
    name: "Lancaster, NE",
    market: "Lincoln",
    status: "LAGGING",
    lastPollLabel: "Dec 5, 01:12 CT",
    pollAgeHours: 28,
    recordingLagDays: "4\u201310 days",
    note: "Last successful poll is older than 26 hours; rows may be missing.",
  },
  {
    id: "pottawattamie-ia",
    name: "Pottawattamie, IA",
    market: "Council Bluffs",
    status: "DEGRADED",
    lastPollLabel: "Dec 6, 03:40 CT",
    pollAgeHours: 1.5,
    recordingLagDays: "5\u201312 days",
    note: "Schema drift detected; circuit breaker is holding new rows for review.",
  },
  {
    id: "polk-ia",
    name: "Polk, IA",
    market: "Des Moines",
    status: "FRESH",
    lastPollLabel: "Dec 6, 04:49 CT",
    pollAgeHours: 0.35,
    recordingLagDays: "3\u20138 days",
    note: "Delta poll on assessor transfer date.",
  },
  {
    id: "minnehaha-sd",
    name: "Minnehaha, SD",
    market: "Sioux Falls",
    status: "NO PUBLIC FEED",
    lastPollLabel: "Never",
    pollAgeHours: null,
    recordingLagDays: "Unknown",
    note: "No usable unauthenticated sale-records feed is assumed in this sample. Gated feeds are never scraped.",
  },
];

export type PropertyType = "Multifamily" | "Industrial" | "Retail" | "Office" | "Self-Storage" | "Land";

export type SampleSale = {
  id: string;
  address: string;
  city: string;
  county: CountyId;
  lat: number;
  lng: number;
  propertyType: PropertyType;
  /** Units for multifamily/self-storage, otherwise null */
  units: number | null;
  sqft: number | null;
  saleDate: string;
  recordedDate: string;
  price: number;
  buyer: string;
  seller: string;
  /** Trigger the outreach pack leans on */
  trigger: TriggerType;
};

export type TriggerType = "RECENT_SALE" | "PERMIT" | "ASSESSMENT_SPIKE" | "TAX_DELINQUENT" | "CMBS_MATURITY";

export const TRIGGER_LABEL: Record<TriggerType, string> = {
  RECENT_SALE: "Recent sale",
  PERMIT: "Permit > $100k",
  ASSESSMENT_SPIKE: "Assessment spike > 15%",
  TAX_DELINQUENT: "Tax delinquency",
  CMBS_MATURITY: "CMBS loan maturity",
};

export const TRIGGER_GLYPH: Record<TriggerType, string> = {
  RECENT_SALE: "\u25C6",
  PERMIT: "\u25A0",
  ASSESSMENT_SPIKE: "\u25B2",
  TAX_DELINQUENT: "\u2691",
  CMBS_MATURITY: "\u23F3",
};

export const SAMPLE_SALES: SampleSale[] = [
  { id: "SMP-S01", address: "1200 Sample Ridge Dr", city: "Omaha", county: "douglas-ne", lat: 41.2611, lng: -96.0102, propertyType: "Multifamily", units: 96, sqft: 88000, saleDate: "2026-12-04", recordedDate: "2026-12-05", price: 8_150_000, buyer: "Sample Harbor Holdings LLC", seller: "Example Prairie Partners LP", trigger: "RECENT_SALE" },
  { id: "SMP-S02", address: "455 Example Commerce Pkwy", city: "Omaha", county: "douglas-ne", lat: 41.2284, lng: -95.9681, propertyType: "Industrial", units: null, sqft: 112000, saleDate: "2026-12-03", recordedDate: "2026-12-05", price: 9_400_000, buyer: "Demo Logistics Fund II LLC", seller: "Sample Freight Realty Inc", trigger: "RECENT_SALE" },
  { id: "SMP-S03", address: "9800 Placeholder Plaza", city: "Papillion", county: "sarpy-ne", lat: 41.1502, lng: -96.0431, propertyType: "Retail", units: null, sqft: 24500, saleDate: "2026-12-02", recordedDate: "2026-12-05", price: 4_250_000, buyer: "Mock Retail Ventures LLC", seller: "Example NNN Trust", trigger: "PERMIT" },
  { id: "SMP-S04", address: "310 Fictional Heights Ln", city: "Bellevue", county: "sarpy-ne", lat: 41.1368, lng: -95.9179, propertyType: "Multifamily", units: 48, sqft: 41000, saleDate: "2026-12-04", recordedDate: "2026-12-05", price: 4_980_000, buyer: "Illustrative Living LLC", seller: "Sample Bluff Apartments LLC", trigger: "RECENT_SALE" },
  { id: "SMP-S05", address: "2750 Demo Foundry St", city: "Lincoln", county: "lancaster-ne", lat: 40.8421, lng: -96.6804, propertyType: "Industrial", units: null, sqft: 64000, saleDate: "2026-11-30", recordedDate: "2026-12-03", price: 5_100_000, buyer: "Sample Capital Yard LLC", seller: "Example Foundry Co", trigger: "ASSESSMENT_SPIKE" },
  { id: "SMP-S06", address: "640 Mock Haymarket Ave", city: "Lincoln", county: "lancaster-ne", lat: 40.8118, lng: -96.7108, propertyType: "Office", units: null, sqft: 38000, saleDate: "2026-11-29", recordedDate: "2026-12-03", price: 3_300_000, buyer: "Placeholder Office Group LLC", seller: "Sample Downtown Holdings", trigger: "TAX_DELINQUENT" },
  { id: "SMP-S07", address: "1500 Example Bluffs Blvd", city: "Council Bluffs", county: "pottawattamie-ia", lat: 41.2488, lng: -95.8412, propertyType: "Multifamily", units: 72, sqft: 66500, saleDate: "2026-11-28", recordedDate: "2026-12-04", price: 6_240_000, buyer: "Mock River Rentals LLC", seller: "Demo Bluff Capital LP", trigger: "RECENT_SALE" },
  { id: "SMP-S08", address: "88 Sample Gateway Rd", city: "Des Moines", county: "polk-ia", lat: 41.6032, lng: -93.5901, propertyType: "Self-Storage", units: 410, sqft: 52000, saleDate: "2026-12-03", recordedDate: "2026-12-05", price: 6_900_000, buyer: "Example Storage REIT Sub LLC", seller: "Sample Lockbox Partners", trigger: "RECENT_SALE" },
  { id: "SMP-S09", address: "4100 Placeholder Univ Ave", city: "Des Moines", county: "polk-ia", lat: 41.6105, lng: -93.6672, propertyType: "Retail", units: null, sqft: 18200, saleDate: "2026-12-01", recordedDate: "2026-12-04", price: 2_850_000, buyer: "Demo Strip Holdings LLC", seller: "Example Univ Retail LP", trigger: "PERMIT" },
  { id: "SMP-S10", address: "7 Mock Falls Park Way", city: "Sioux Falls", county: "minnehaha-sd", lat: 43.5598, lng: -96.7152, propertyType: "Multifamily", units: 120, sqft: 104000, saleDate: "2026-11-25", recordedDate: "2026-12-02", price: 11_800_000, buyer: "Sample Falls Residential LLC", seller: "Illustrative Dakota Partners", trigger: "CMBS_MATURITY" },
];

export type SampleSignal = {
  id: string;
  address: string;
  city: string;
  county: CountyId;
  lat: number;
  lng: number;
  propertyType: PropertyType;
  units: number | null;
  /** 0-100 deterministic SIA signal score (sample). */
  score: number;
  triggers: TriggerType[];
  detail: string;
  /** Ask / reference price used to pre-fill the Screener, if any. */
  referencePrice: number;
  owner: string;
};

export const SAMPLE_SIGNALS: SampleSignal[] = [
  { id: "SMP-G01", address: "3300 Sample Maple St", city: "Omaha", county: "douglas-ne", lat: 41.2889, lng: -95.9702, propertyType: "Multifamily", units: 84, score: 93, triggers: ["CMBS_MATURITY", "TAX_DELINQUENT", "PERMIT"], detail: "Sample conduit loan matures in 7 months; 2nd-half taxes unpaid; $410k roof/envelope permit filed.", referencePrice: 7_200_000, owner: "Example Maple Apartments LLC" },
  { id: "SMP-G02", address: "1010 Demo Industrial Cir", city: "Omaha", county: "douglas-ne", lat: 41.2209, lng: -96.0344, propertyType: "Industrial", units: null, score: 88, triggers: ["ASSESSMENT_SPIKE", "CMBS_MATURITY"], detail: "Sample assessment up 22% YoY; sample loan matures within 12 months.", referencePrice: 6_850_000, owner: "Mock Industrial Holdco LLC" },
  { id: "SMP-G03", address: "6200 Placeholder Retail Row", city: "Papillion", county: "sarpy-ne", lat: 41.1611, lng: -96.0265, propertyType: "Retail", units: null, score: 74, triggers: ["PERMIT", "ASSESSMENT_SPIKE"], detail: "Sample $185k TI permit and 17% assessment increase.", referencePrice: 3_900_000, owner: "Sample Retail Row LP" },
  { id: "SMP-G04", address: "815 Fictional Capitol Ave", city: "Lincoln", county: "lancaster-ne", lat: 40.8062, lng: -96.6921, propertyType: "Office", units: null, score: 86, triggers: ["TAX_DELINQUENT", "ASSESSMENT_SPIKE"], detail: "Sample delinquent taxes across two cycles plus 19% reassessment.", referencePrice: 2_600_000, owner: "Demo Capitol Office LLC" },
  { id: "SMP-G05", address: "2020 Example Lakeshore Dr", city: "Council Bluffs", county: "pottawattamie-ia", lat: 41.2705, lng: -95.8801, propertyType: "Multifamily", units: 60, score: 69, triggers: ["PERMIT"], detail: "Sample $128k renovation permit; no other stacked signals.", referencePrice: 5_100_000, owner: "Mock Lakeshore Rentals LLC" },
  { id: "SMP-G06", address: "950 Sample East Village Ct", city: "Des Moines", county: "polk-ia", lat: 41.5921, lng: -93.6051, propertyType: "Multifamily", units: 132, score: 91, triggers: ["CMBS_MATURITY", "ASSESSMENT_SPIKE", "TAX_DELINQUENT"], detail: "Sample ABS-EE maturity in 5 months, 24% reassessment, partial tax delinquency.", referencePrice: 14_900_000, owner: "Example East Village Owner LLC" },
  { id: "SMP-G07", address: "5 Demo Prairie Storage Rd", city: "Des Moines", county: "polk-ia", lat: 41.5555, lng: -93.7011, propertyType: "Self-Storage", units: 320, score: 58, triggers: ["ASSESSMENT_SPIKE"], detail: "Sample assessment up 16% YoY; single signal.", referencePrice: 5_400_000, owner: "Sample Prairie Storage LLC" },
  { id: "SMP-G08", address: "12 Mock Cascade Blvd", city: "Sioux Falls", county: "minnehaha-sd", lat: 43.5301, lng: -96.7502, propertyType: "Multifamily", units: 144, score: 85, triggers: ["CMBS_MATURITY", "PERMIT"], detail: "Sample loan matures in 9 months; $260k amenity permit.", referencePrice: 16_200_000, owner: "Illustrative Cascade Partners LP" },
];

export type CityCenter = { id: string; label: string; lat: number; lng: number };

export const CITY_CENTERS: CityCenter[] = [
  { id: "omaha", label: "Omaha, NE", lat: 41.2565, lng: -95.9345 },
  { id: "lincoln", label: "Lincoln, NE", lat: 40.8136, lng: -96.7026 },
  { id: "council-bluffs", label: "Council Bluffs, IA", lat: 41.2619, lng: -95.8608 },
  { id: "des-moines", label: "Des Moines, IA", lat: 41.5868, lng: -93.625 },
  { id: "sioux-falls", label: "Sioux Falls, SD", lat: 43.5446, lng: -96.7311 },
];

export function countyName(id: CountyId): string {
  return COUNTY_SYNC.find((c) => c.id === id)?.name ?? id;
}

// ---------------------------------------------------------------------------
// Admin sample data
// ---------------------------------------------------------------------------

export type ConnectorHealth = {
  id: string;
  name: string;
  status: "OK" | "DEGRADED" | "DOWN";
  detail: string;
  lastSuccessLabel: string;
  rowsLast24h: number;
};

export const SAMPLE_CONNECTORS: ConnectorHealth[] = [
  { id: "c1", name: "Douglas, NE \u2014 ArcGIS REST", status: "OK", detail: "Schema hash matches baseline.", lastSuccessLabel: "Dec 6, 04:55 CT", rowsLast24h: 41 },
  { id: "c2", name: "Sarpy, NE \u2014 ArcGIS REST", status: "OK", detail: "Schema hash matches baseline.", lastSuccessLabel: "Dec 6, 04:58 CT", rowsLast24h: 17 },
  { id: "c3", name: "Lancaster, NE \u2014 open data", status: "DEGRADED", detail: "No successful poll for 28h; retrying with backoff.", lastSuccessLabel: "Dec 5, 01:12 CT", rowsLast24h: 0 },
  { id: "c4", name: "Pottawattamie, IA \u2014 ArcGIS REST", status: "DEGRADED", detail: "Schema drift: 2 fields renamed. Circuit breaker holding rows.", lastSuccessLabel: "Dec 6, 03:40 CT", rowsLast24h: 6 },
  { id: "c5", name: "Polk, IA \u2014 open data", status: "OK", detail: "Schema hash matches baseline.", lastSuccessLabel: "Dec 6, 04:49 CT", rowsLast24h: 29 },
  { id: "c6", name: "Minnehaha, SD", status: "DOWN", detail: "No public unauthenticated feed. Intentionally not polled.", lastSuccessLabel: "Never", rowsLast24h: 0 },
  { id: "c7", name: "SEC EDGAR \u2014 ABS-EE", status: "OK", detail: "Maturity watchlist refreshed.", lastSuccessLabel: "Dec 6, 02:30 CT", rowsLast24h: 12 },
];

export type RefundException = {
  id: string;
  customer: string;
  product: string;
  amountUsd: number;
  reason: string;
  autoRule: string;
};

export const SAMPLE_REFUNDS: RefundException[] = [
  { id: "RF-1041", customer: "sample.user.a@example.invalid", product: "Quick Screen", amountUsd: 69, reason: "OM was a scanned image with no extractable text; screen could not complete.", autoRule: "Unreadable input \u2192 auto-refund eligible" },
  { id: "RF-1042", customer: "sample.user.b@example.invalid", product: "Full Deep Dive", amountUsd: 199, reason: "Job failed validation gate twice; no workbook delivered.", autoRule: "Failed deliverable \u2192 auto-refund eligible" },
  { id: "RF-1043", customer: "sample.user.c@example.invalid", product: "Signal Pro", amountUsd: 149, reason: "Customer reports county feed was stale for 3 days.", autoRule: "SLA breach > 48h \u2192 Principal review" },
];

export type MonthlyCheck = { id: string; minutes: number; label: string; detail: string };

export const MONTHLY_CHECKS: MonthlyCheck[] = [
  { id: "m1", minutes: 10, label: "Connector health sweep", detail: "Clear every non-OK county connector or document why it stays paused." },
  { id: "m2", minutes: 10, label: "Refund & exception queue", detail: "Approve or deny queued exceptions; confirm auto-refund rules fired correctly." },
  { id: "m3", minutes: 15, label: "MRR, churn & margin review", detail: "Compare MRR, gross margin and cost per screen against targets." },
  { id: "m4", minutes: 15, label: "Score calibration spot-check", detail: "Open 5 sampled 85+ signals and 5 screens; confirm citations resolve." },
  { id: "m5", minutes: 10, label: "Embargo & roadmap decision", detail: "Confirm Principal First-Look window; pick one improvement for next month." },
];
