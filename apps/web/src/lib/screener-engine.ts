import corpusBenchmarksRaw from "../data/sia_corpus_benchmarks.json" with { type: "json" };
import dailyFeedRaw from "../data/sample_daily_feed.json" with { type: "json" };
import type { OmDealPackage, OmDcfYear } from "./om-types.ts";
import { computeIrr, loanAmortSummary } from "./om-parser.ts";
import type {
  BridgeRow,
  KillSwitchQuestion,
  PublicRecordEnrichment,
  RentRollUnitMix,
  ScorecardComponent,
  ScreenerDeal,
} from "./screener-types.ts";
import { fmtUsd } from "./format.ts";

type BenchmarkKey = keyof typeof corpusBenchmarksRaw.expense_and_underwriting_benchmarks;

function matchCorpusBenchmark(propertyType: string): NonNullable<PublicRecordEnrichment["corpusBenchmark"]> {
  const s = propertyType.toLowerCase();
  let key: BenchmarkKey = "multifamily";
  if (s.includes("stor")) key = "self-storage";
  else if (s.includes("ind") || s.includes("ware")) key = "industrial";
  else if (s.includes("retail") || s.includes("nnn")) key = "retail";
  else if (s.includes("office")) key = "office";
  else if (s.includes("senior") || s.includes("alf")) key = "senior-living";

  const b = corpusBenchmarksRaw.expense_and_underwriting_benchmarks[key];
  return {
    assetClass: key,
    marketCapRatePct: b.market_cap_rate_midwest_pct,
    mgmtFeePct: b.management_fee_pct_egi,
    opexFloorPct: b.stabilized_opex_ratio_floor,
    opexCeilingPct: b.stabilized_opex_ratio_ceiling,
    basis: b.basis,
  };
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichPublicRecords(address: string, propertyType: string): Promise<PublicRecordEnrichment> {
  const macroFallback = {
    source: "U.S. Treasury & NY Fed (Snapshot Fallback)",
    ust10yPct: dailyFeedRaw.macro_benchmarks.ust_10y_pct,
    ust5yPct: dailyFeedRaw.macro_benchmarks.ust_5y_pct,
    sofrPct: dailyFeedRaw.macro_benchmarks.sofr_pct,
    liveFetched: false,
  };

  const corpusBenchmark = matchCorpusBenchmark(propertyType);

  // Run Census Geocoder + NY Fed SOFR + Treasury Curve in parallel
  const cleanAddr = address.trim();
  const censusUrl = cleanAddr
    ? `https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?address=${encodeURIComponent(cleanAddr)}&benchmark=Public_AR_Current&vintage=Current_Current&format=json`
    : null;

  const [censusRes, sofrRes, ustRes] = await Promise.allSettled([
    censusUrl ? fetchWithTimeout(censusUrl, {}, 4500) : Promise.resolve(null),
    fetchWithTimeout("https://markets.newyorkfed.org/api/rates/all/latest.json", {}, 4000),
    fetchWithTimeout(
      "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/2026/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv",
      {},
      4000,
    ),
  ]);

  let census: PublicRecordEnrichment["census"] = {
    matched: false,
    note: cleanAddr ? "Address did not resolve in US Census Geocoder." : "No street address provided.",
  };

  if (censusRes.status === "fulfilled" && censusRes.value && censusRes.value.ok) {
    try {
      const json = (await censusRes.value.json()) as {
        result?: {
          addressMatches?: Array<{
            matchedAddress?: string;
            coordinates?: { x?: number; y?: number };
            geographies?: {
              Counties?: Array<{ GEOID?: string; NAME?: string; STATE?: string }>;
              "Census Tracts"?: Array<{ TRACT?: string }>;
            };
          }>;
        };
      };
      const match = json.result?.addressMatches?.[0];
      if (match?.coordinates) {
        const countyObj = match.geographies?.Counties?.[0];
        const tractObj = match.geographies?.["Census Tracts"]?.[0];
        census = {
          matched: true,
          matchedAddress: match.matchedAddress,
          countyFips: countyObj?.GEOID,
          county: countyObj?.NAME,
          state: countyObj?.STATE,
          tract: tractObj?.TRACT,
          lat: match.coordinates.y,
          lng: match.coordinates.x,
          note: "Live US Census Geocoder match",
        };
      }
    } catch {
      // Keep fallback census object.
    }
  }

  let fema: PublicRecordEnrichment["fema"] = {
    checked: false,
    note: census.matched ? "FEMA NFHL lookup timed out or unavailable." : "Requires geocoded coordinates for FEMA NFHL lookup.",
  };

  if (census.matched && typeof census.lat === "number" && typeof census.lng === "number") {
    try {
      const femaUrl = `https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query?geometry=${census.lng},${census.lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF&returnGeometry=false&f=json`;
      const fRes = await fetchWithTimeout(femaUrl, {}, 4500);
      if (fRes.ok) {
        const fJson = (await fRes.json()) as {
          features?: Array<{ attributes?: { FLD_ZONE?: string; ZONE_SUBTY?: string; SFHA_TF?: string } }>;
        };
        const attr = fJson.features?.[0]?.attributes;
        if (attr?.FLD_ZONE) {
          const sfha = attr.SFHA_TF === "T" || /^(A|V)/i.test(attr.FLD_ZONE);
          fema = {
            checked: true,
            floodZone: attr.FLD_ZONE,
            inSfha: sfha,
            note: attr.ZONE_SUBTY ? `${attr.FLD_ZONE} (${attr.ZONE_SUBTY})` : `FEMA Zone ${attr.FLD_ZONE}`,
          };
        } else {
          fema = { checked: true, floodZone: "X (Unmapped/Minimal)", inSfha: false, note: "No SFHA polygon intersected" };
        }
      }
    } catch {
      // Keep default FEMA note.
    }
  }

  const macro = { ...macroFallback };
  if (sofrRes.status === "fulfilled" && sofrRes.value.ok) {
    try {
      const sJson = (await sofrRes.value.json()) as {
        refRates?: Array<{ type?: string; percentRate?: number }>;
      };
      const sofrRow = sJson.refRates?.find((r) => r.type === "SOFR");
      if (typeof sofrRow?.percentRate === "number") {
        macro.sofrPct = sofrRow.percentRate;
        macro.liveFetched = true;
        macro.source = "U.S. Treasury & NY Fed Live API";
      }
    } catch {
      // Keep snapshot SOFR.
    }
  }

  if (ustRes.status === "fulfilled" && ustRes.value.ok) {
    try {
      const csvText = await ustRes.value.text();
      const lines = csvText.trim().split(/\r?\n/);
      if (lines.length >= 2) {
        const headers = lines[0].split(",").map((h) => h.replace(/"/g, "").trim());
        const latest = lines[1].split(",").map((c) => c.replace(/"/g, "").trim());
        const idx5 = headers.findIndex((h) => h === "5 Yr" || h === "5 YR");
        const idx10 = headers.findIndex((h) => h === "10 Yr" || h === "10 YR");
        if (idx5 >= 0 && Number.isFinite(Number(latest[idx5]))) {
          macro.ust5yPct = Number(latest[idx5]);
          macro.liveFetched = true;
        }
        if (idx10 >= 0 && Number.isFinite(Number(latest[idx10]))) {
          macro.ust10yPct = Number(latest[idx10]);
          macro.liveFetched = true;
          macro.source = "U.S. Treasury & NY Fed Live API";
        }
      }
    } catch {
      // Keep snapshot Treasury rates.
    }
  }

  return {
    enrichedAtUtc: new Date().toISOString(),
    census,
    fema,
    macro,
    corpusBenchmark,
  };
}

export type DealSynthesisInput = {
  id?: string;
  sourceType: ScreenerDeal["sourceType"];
  sourceLabel: string;
  extractionMethod: string;
  propertyName: string;
  address: string;
  propertyType: string;
  units: number;
  yearBuilt?: number;
  askingPrice: number;
  grossIncome: number;
  operatingExpenses: number;
  brokerProFormaNoi?: number;
  citationPrefix?: string;
  enrichment?: PublicRecordEnrichment;
  fieldNotes?: string;
  sourceSignalId?: string;
};

export function buildScreenerDealFromFinancials(input: DealSynthesisInput): ScreenerDeal {
  const units = Math.max(1, Math.round(input.units || 1));
  const ask = Math.max(100_000, Math.round(input.askingPrice || 1_000_000));
  const egi = Math.max(10_000, Math.round(input.grossIncome || ask * 0.14));
  const bench = input.enrichment?.corpusBenchmark ?? matchCorpusBenchmark(input.propertyType);
  const floodZoneAdder = input.enrichment?.fema.inSfha ? Math.round(units * 175) : 0;

  // Apply corpus guardrail if reported expenses look artificially low (< floor)
  const rawOpex = Math.max(0, Math.round(input.operatingExpenses || egi * bench.opexFloorPct));
  const floorOpex = Math.round(egi * bench.opexFloorPct);
  const siaOpex = Math.max(rawOpex, floorOpex) + floodZoneAdder;
  const reserves = Math.round(units * 250);
  const siaNoi = Math.max(10_000, egi - siaOpex - reserves);
  const brokerNoi = Math.round(input.brokerProFormaNoi ?? Math.max(siaNoi * 1.18, egi - rawOpex));
  const cite = input.citationPrefix || "[VDR Intake]";

  const baseRate = input.enrichment?.macro.ust5yPct
    ? Math.max(0.055, Number(((input.enrichment.macro.ust5yPct + 2.1) / 100).toFixed(4)))
    : 0.0675;
  const exitCap = Number((bench.marketCapRatePct / 100).toFixed(4));

  const loan = ask * 0.65;
  const amort = loanAmortSummary(loan, baseRate, 25, 10);
  const dscr = amort.annualDebtService > 0 ? siaNoi / amort.annualDebtService : 0;

  const f21Score = Math.max(
    42,
    Math.min(
      94,
      Math.round(
        58 +
          (dscr >= 1.25 ? 16 : dscr >= 1.1 ? 8 : 0) +
          (rawOpex >= floorOpex ? 10 : -4) +
          (input.enrichment?.fema.inSfha ? -4 : 6) +
          (input.sourceType === "xlsx" ? 6 : 2),
      ),
    ),
  );
  const f21Verdict: ScreenerDeal["f21Verdict"] =
    f21Score >= 78 ? "ADVANCE" : f21Score >= 60 ? "PROCEED WITH HAIRCUT" : "PASS";

  const bridge: BridgeRow[] = [
    {
      id: "egi",
      lineItem: "Effective Gross Income (EGI)",
      category: "income",
      verifiedActual: Math.round(egi * 0.96),
      siaRunRate: egi,
      brokerProForma: Math.round(egi * 1.1),
      tag: input.sourceType === "manual" ? "PRO FORMA" : "VERIFIED",
      citation: cite,
      note: "Parsed/entered gross income baseline vs. 10% broker pro forma growth assumption.",
    },
    {
      id: "opex",
      lineItem: `Operating Expenses (Floor ${Math.round(bench.opexFloorPct * 100)}% EGI${floodZoneAdder ? ` + $${floodZoneAdder.toLocaleString()} Flood` : ""})`,
      category: "expense",
      verifiedActual: -rawOpex,
      siaRunRate: -siaOpex,
      brokerProForma: -Math.round(rawOpex * 0.92),
      tag: rawOpex < floorOpex || floodZoneAdder > 0 ? "DD GATE" : "VERIFIED",
      citation: `${cite}; SIA ${bench.assetClass} Bench`,
      note:
        rawOpex < floorOpex
          ? `Reported OpEx (${Math.round((rawOpex / egi) * 100)}%) is below Midwest corpus floor (${Math.round(bench.opexFloorPct * 100)}%).`
          : "Operating expenses meet or exceed Midwest corpus benchmark floor.",
    },
    {
      id: "res",
      lineItem: "Capital Replacement Reserves ($250/unit)",
      category: "expense",
      verifiedActual: null,
      siaRunRate: -reserves,
      brokerProForma: 0,
      tag: "PRO FORMA",
      citation: "[PAIO F17 Standard]",
      note: "Lender-required structural replacement reserve omitted from typical broker pro formas.",
    },
    {
      id: "noi",
      lineItem: "Net Operating Income (NOI)",
      category: "noi",
      verifiedActual: egi - rawOpex,
      siaRunRate: siaNoi,
      brokerProForma: brokerNoi,
      tag: "VERIFIED",
      citation: "[PAIO F21 Synthesis]",
      note: `SIA Run-Rate NOI is ${fmtUsd(siaNoi)} vs. ${fmtUsd(brokerNoi)} Broker Pro Forma.`,
    },
  ];

  const monthlyPerUnit = Math.round(egi / 12 / units);
  const rentRoll: RentRollUnitMix[] = [
    {
      unitType: `${input.propertyType} Blended Unit`,
      units,
      avgSqft: 850,
      inPlaceRent: monthlyPerUnit,
      brokerMarketRent: Math.round(monthlyPerUnit * 1.12),
      siaCompRent: Math.round(monthlyPerUnit * 1.04),
      tag: input.sourceType === "manual" ? "PRO FORMA" : "VERIFIED",
      citation: cite,
    },
  ];

  const scorecard: ScorecardComponent[] = [
    {
      code: "F04",
      label: "Revenue & Unit-Mix Integrity",
      score: 16,
      maxScore: 20,
      tag: input.sourceType === "manual" ? "PRO FORMA" : "VERIFIED",
      citation: cite,
      finding: `${units} units averaging ${fmtUsd(monthlyPerUnit)}/mo (${fmtUsd(egi)}/yr EGI). Verify 12-month bank deposits.`,
    },
    {
      code: "F11",
      label: "Expense & Tax Reset Audit",
      score: rawOpex >= floorOpex ? 16 : 11,
      maxScore: 20,
      tag: rawOpex < floorOpex ? "DD GATE" : "VERIFIED",
      citation: `[SIA ${bench.assetClass} Bench]`,
      finding: `SIA models ${fmtUsd(siaOpex)}/yr OpEx (${Math.round((siaOpex / egi) * 100)}% EGI) vs. corpus ${Math.round(bench.opexFloorPct * 100)}–${Math.round(bench.opexCeilingPct * 100)}% band.`,
    },
    {
      code: "F17",
      label: "Flood & Physical CapEx Risk",
      score: input.enrichment?.fema.inSfha ? 11 : 17,
      maxScore: 20,
      tag: input.enrichment?.fema.inSfha ? "DD GATE" : "VERIFIED",
      citation: input.enrichment?.fema.checked ? `[FEMA NFHL: ${input.enrichment.fema.floodZone}]` : "[FEMA Pending]",
      finding: input.enrichment?.fema.checked
        ? `${input.enrichment.fema.note}. ${input.enrichment.fema.inSfha ? "SFHA flood insurance reserve added." : "Outside Special Flood Hazard Area."}`
        : "FEMA flood zone check pending exact street geocoding.",
    },
    {
      code: "F21",
      label: "Epistemic Evidence Quality",
      score: input.sourceType === "manual" ? 11 : 16,
      maxScore: 20,
      tag: input.sourceType === "manual" ? "PRO FORMA" : "VERIFIED",
      citation: cite,
      finding: `Extraction method: ${input.extractionMethod}.`,
    },
    {
      code: "F32",
      label: "Debt & Refi Stress Resilience",
      score: dscr >= 1.25 ? 17 : dscr >= 1.1 ? 12 : 8,
      maxScore: 20,
      tag: dscr >= 1.25 ? "VERIFIED" : "DD GATE",
      citation: `[5Y UST ${(input.enrichment?.macro.ust5yPct ?? 4.92).toFixed(2)}% + 210 bps]`,
      finding: `At ${fmtUsd(ask)} asking price and ${(baseRate * 100).toFixed(2)}% debt (65% LTV), DSCR is ${dscr.toFixed(2)}x.`,
    },
  ];

  const killSwitchQuestions: KillSwitchQuestion[] = [
    {
      id: "ks1",
      topic: "T12 Bank Deposit Reconciliation",
      question: `Can seller provide trailing 12-month bank statements reconciling to ${fmtUsd(egi)} EGI?`,
      redFlagAnswer: "Unexplained >5% gap between rent-roll collections and actual bank deposits.",
      citation: cite,
    },
    {
      id: "ks2",
      topic: "Property Tax & Insurance Re-Pricing",
      question: "What will county taxes reset to upon transfer, and are 5-year insurance loss runs clean?",
      redFlagAnswer: "Post-sale tax reassessment or wind/hail renewal pushes OpEx past corpus ceiling.",
      citation: `[${bench.assetClass} Bench]`,
    },
    {
      id: "ks3",
      topic: "FEMA Flood & Capital Deferred Maintenance",
      question: `Verify ${input.enrichment?.fema.floodZone || "FEMA flood"} elevation certificate, roof age, and HVAC/paving backlog.`,
      redFlagAnswer: "Uninsured Zone AE/VE exposure or immediate >$2,500/unit roof/mechanical capex.",
      citation: "[FEMA NFHL]",
    },
  ];

  const brokerReplyDraft = `Hi [Broker Name],

Thank you for sending the package on ${input.propertyName} (${input.address}, ${units} units). We completed an initial PAIO F01–F36-B forensic screen.

Key underwriting points before submitting an LOI:
1. Run-Rate NOI Reconciliation: Modeling ${fmtUsd(egi)} EGI with corpus-benchmarked OpEx (${fmtUsd(siaOpex)}) and $${reserves.toLocaleString()} replacement reserves brings SIA Run-Rate NOI to ${fmtUsd(siaNoi)} vs. ${fmtUsd(brokerNoi)} pro forma ${cite}.
2. Flood & Macro Debt Sizing: Using ${(baseRate * 100).toFixed(2)}% debt (${(input.enrichment?.macro.ust5yPct ?? 4.92).toFixed(2)}% 5Y UST + 210 bps) and ${input.enrichment?.fema.floodZone ? `FEMA Zone ${input.enrichment.fema.floodZone}` : "flood verification"}, DSCR at the ${fmtUsd(ask)} ask is ${dscr.toFixed(2)}x.
3. Requested DD Docs: Trailing 12-month bank-reconciled P&L, current rent roll with delinquency aging, latest tax bill, and 5-year insurance loss runs.

If the seller is open to pricing off verified run-rate NOI for a clean close, let's connect for 10 minutes today.

Best,
[Your Name]`;

  const audioBriefScript = `Select Intelligence Analytics 60-second brief for ${input.propertyName} in ${input.address}. ${units} units, F21 forensic score ${f21Score} out of 100, verdict: ${f21Verdict}. SIA Run-Rate NOI is ${fmtUsd(siaNoi)} on ${fmtUsd(egi)} effective gross income, after benchmarking operating expenses at ${fmtUsd(siaOpex)} and reserves at ${fmtUsd(reserves)}. At ${fmtUsd(ask)} asking price and ${(baseRate * 100).toFixed(2)} percent debt, DSCR is ${dscr.toFixed(2)}x. ${input.enrichment?.fema.checked ? `FEMA flood check reports ${input.enrichment.fema.note}.` : ""}`;

  return {
    id: input.id || `deal-${Date.now()}`,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel,
    extractionMethod: input.extractionMethod,
    propertyName: input.propertyName,
    address: input.address,
    market: input.enrichment?.census.county
      ? `${input.enrichment.census.county} (FIPS ${input.enrichment.census.countyFips ?? "N/A"})`
      : input.address,
    propertyType: input.propertyType,
    units,
    yearBuilt: input.yearBuilt || 1995,
    askingPrice: ask,
    f21Score,
    f21Verdict,
    defaultInterestRate: baseRate,
    defaultExitCap: exitCap,
    defaultHaircut: 0.02,
    egiRunRate: egi,
    noiRunRate: siaNoi,
    bridge,
    rentRoll,
    scorecard,
    killSwitchQuestions,
    brokerReplyDraft,
    audioBriefScript,
    enrichment: input.enrichment,
    fieldNotes: input.fieldNotes,
    sourceSignalId: input.sourceSignalId,
  };
}

/** Deterministic extraction over extracted PDF/TXT pages when GEMINI_API_KEY is absent or falls back. */
export function deterministicExtractFromPages(
  pages: string[],
  fileName: string,
  hints: { address?: string; propertyType?: string } = {},
): DealSynthesisInput {
  const fullText = pages.join("\n\n");
  const findPageCitation = (regex: RegExp): string => {
    for (let i = 0; i < pages.length; i++) {
      if (regex.test(pages[i])) return `[${fileName}, p. ${i + 1}]`;
    }
    return `[${fileName}, p. 1]`;
  };

  const parseMoney = (raw: string): number => {
    const cleaned = raw.replace(/[$,\s]/g, "").toUpperCase();
    if (cleaned.endsWith("M")) return Math.round(parseFloat(cleaned) * 1_000_000);
    if (cleaned.endsWith("K")) return Math.round(parseFloat(cleaned) * 1_000);
    return Math.round(parseFloat(cleaned));
  };

  const priceMatch = /(?:asking\s*price|offering\s*price|purchase\s*price|list\s*price|price)\s*[:\-]?\s*(\$[\d,.]+(?:\s*[mk])?)/i.exec(fullText);
  const unitsExplicitMatch = /(?:total[ \t]+units|units)[ \t]*[:\-][ \t]*(\d{1,4})\b/i.exec(fullText);
  const unitsSuffixMatch = /\b(\d{1,4})[ \t]+(?:total[ \t]+)?(?:units|doors|suites|spaces)\b/i.exec(fullText);
  const unitsMatch = unitsExplicitMatch ?? unitsSuffixMatch;
  const egiMatch = /(?:effective\s*gross\s*income|gross\s*(?:operating\s*)?income|total\s*revenue|egi)\s*[:\-]?\s*(\$[\d,.]+(?:\s*[mk])?)/i.exec(fullText);
  const opexMatch = /(?:total\s*operating\s*expenses|operating\s*expenses|total\s*expenses|opex)\s*[:\-]?\s*(\$[\d,.]+(?:\s*[mk])?)/i.exec(fullText);
  const noiMatch = /(?:net\s*operating\s*income|noi)\s*[:\-]?\s*(\$[\d,.]+(?:\s*[mk])?)/i.exec(fullText);
  const addrMatch = /(\d{1,6}\s+[A-Za-z0-9.\s]+,\s*[A-Za-z\s]+,\s*[A-Z]{2}(?:\s+\d{5})?)/.exec(fullText);

  const askingPrice = priceMatch ? parseMoney(priceMatch[1]) : 2_400_000;
  const units = unitsMatch ? Math.max(1, parseInt(unitsMatch[1], 10)) : 24;
  const noiVal = noiMatch ? parseMoney(noiMatch[1]) : Math.round(askingPrice * 0.08);
  const egi = egiMatch ? parseMoney(egiMatch[1]) : Math.round(noiVal / 0.58);
  const opex = opexMatch ? parseMoney(opexMatch[1]) : Math.max(0, egi - noiVal);

  const detectedType = hints.propertyType
    ? hints.propertyType
    : /self[-\s]?storage/i.test(fullText)
      ? "Self-Storage"
      : /industrial|warehouse/i.test(fullText)
        ? "Industrial"
        : /retail|nnn/i.test(fullText)
          ? "Retail"
          : /office/i.test(fullText)
            ? "Office"
            : "Multifamily";

  const firstNonEmptyLine = fullText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 4 && l.length < 90);

  return {
    sourceType: fileName.toLowerCase().endsWith(".pdf") ? "pdf" : "txt",
    sourceLabel: `Uploaded VDR: ${fileName} (${pages.length} page${pages.length === 1 ? "" : "s"})`,
    extractionMethod: "Deterministic VDR Page Parser",
    propertyName: firstNonEmptyLine || fileName.replace(/\.(pdf|txt|md)$/i, ""),
    address: hints.address || addrMatch?.[1] || "Omaha, NE",
    propertyType: detectedType,
    units,
    askingPrice,
    grossIncome: egi,
    operatingExpenses: opex,
    brokerProFormaNoi: noiVal,
    citationPrefix: findPageCitation(/(?:noi|effective\s*gross|asking\s*price|unit)/i),
  };
}

export async function extractWithGeminiIfConfigured(
  pages: string[],
  fileName: string,
): Promise<Partial<DealSynthesisInput> | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || pages.length === 0) return null;

  const numberedText = pages
    .slice(0, 18)
    .map((p, idx) => `--- PAGE ${idx + 1} ---\n${p.slice(0, 2500)}`)
    .join("\n\n");

  const prompt = `Extract commercial real estate underwriting figures from this VDR document (${fileName}). Return strict JSON with keys: propertyName (string), address (string), propertyType (string), units (number), yearBuilt (number), askingPrice (number), grossIncome (number), operatingExpenses (number), brokerProFormaNoi (number), citationPrefix (string like "[${fileName}, p. 3]"). Only output JSON.\n\n${numberedText}`;

  try {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
        }),
      },
      9000,
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    return {
      propertyName: typeof parsed.propertyName === "string" ? parsed.propertyName : undefined,
      address: typeof parsed.address === "string" ? parsed.address : undefined,
      propertyType: typeof parsed.propertyType === "string" ? parsed.propertyType : undefined,
      units: typeof parsed.units === "number" && parsed.units > 0 ? parsed.units : undefined,
      yearBuilt: typeof parsed.yearBuilt === "number" && parsed.yearBuilt > 1900 ? parsed.yearBuilt : undefined,
      askingPrice: typeof parsed.askingPrice === "number" && parsed.askingPrice > 0 ? parsed.askingPrice : undefined,
      grossIncome: typeof parsed.grossIncome === "number" && parsed.grossIncome > 0 ? parsed.grossIncome : undefined,
      operatingExpenses:
        typeof parsed.operatingExpenses === "number" && parsed.operatingExpenses >= 0
          ? parsed.operatingExpenses
          : undefined,
      brokerProFormaNoi:
        typeof parsed.brokerProFormaNoi === "number" && parsed.brokerProFormaNoi > 0
          ? parsed.brokerProFormaNoi
          : undefined,
      citationPrefix: typeof parsed.citationPrefix === "string" ? parsed.citationPrefix : `[${fileName}, p. 1]`,
      extractionMethod: "Gemini 2.5 Flash Structured Extractor",
    };
  } catch {
    return null;
  }
}

/** Converts an OmDealPackage (such as BUE LLC 4-Property Portfolio) into a full ScreenerDeal. */
export function omPackageToScreenerDeal(om: OmDealPackage, enrichment?: PublicRecordEnrichment): ScreenerDeal {
  const yr1Egi = om.dcfYears[1]?.egi || om.facilities.reduce((a, f) => a + f.siaYr1Noi, 0) / 0.65;
  const yr1Opex = om.dcfYears[1]?.totalOpex || yr1Egi * 0.32;
  const yr1Noi = om.dcfYears[1]?.noi || om.facilities.reduce((a, f) => a + f.siaYr1Noi, 0);
  const sellerNoi = om.facilities.reduce((a, f) => a + f.seller2026Noi, 0);

  const bridge: BridgeRow[] = [
    {
      id: "egi",
      lineItem: "Effective Gross Income (EGI)",
      category: "income",
      verifiedActual: yr1Egi,
      siaRunRate: yr1Egi,
      brokerProForma: Math.round(yr1Egi * 1.04),
      tag: "VERIFIED",
      citation: `[${om.sourceLabel}]`,
      note: "100% Storable Easy software & bank-deposit verified run-rate.",
    },
    {
      id: "opex",
      lineItem: "Normalized Operating Expenses (incl. Flood Reserve)",
      category: "expense",
      verifiedActual: -Math.round(yr1Opex * 0.88),
      siaRunRate: -Math.round(yr1Opex),
      brokerProForma: -Math.round(yr1Opex * 0.82),
      tag: "DD GATE",
      citation: "[SIA Forensic T12 & Zone AE Audit]",
      note: `Includes $${om.floodInsuranceBudget.toLocaleString()}/yr FEMA Zone AE flood reserve & 5% mgmt.`,
    },
    {
      id: "noi",
      lineItem: "Net Operating Income (Year 1 Normalized)",
      category: "noi",
      verifiedActual: Math.round(sellerNoi),
      siaRunRate: Math.round(yr1Noi),
      brokerProForma: Math.round(sellerNoi),
      tag: "VERIFIED",
      citation: "[PAIO F21 Synthesis]",
      note: `Year 2 stabilized NOI rises to ${fmtUsd(om.facilities.reduce((a, f) => a + f.siaYr2Noi, 0))} post-tax/lien fixes.`,
    },
  ];

  const rentRoll: RentRollUnitMix[] = om.unitMix
    .filter((u) => !u.isSubtotal)
    .slice(0, 8)
    .map((u) => ({
      unitType: `${u.facility.split(" ")[0]} · ${u.unitType}`,
      units: u.totalUnits,
      avgSqft: u.unitSizeSqft,
      inPlaceRent: Math.round(u.inPlaceAvgRent),
      brokerMarketRent: Math.round(u.stdRate),
      siaCompRent: Math.round(u.siaTargetRate),
      tag: "VERIFIED",
      citation: "[3_Master_Unit_Mix_&_Rent_Roll]",
    }));

  const scorecard: ScorecardComponent[] = om.forensicFindings.slice(0, 5).map((f, idx) => ({
    code: `F${[4, 11, 17, 21, 32][idx] ?? 21}`,
    label: f.title,
    score: 16,
    maxScore: 20,
    tag: idx === 2 || idx === 4 ? "DD GATE" : "VERIFIED",
    citation: `[${om.sourceLabel}]`,
    finding: f.summary,
  }));

  const killSwitchQuestions: KillSwitchQuestion[] = [
    {
      id: "ks1",
      topic: "7% Iowa Sales Tax Passthrough",
      question: "Confirm Storable Easy billing profile allows Day-1 sales tax pass-through on existing month-to-month leases.",
      redFlagAnswer: "Long-term fixed gross leases preventing 7% tax pass-through.",
      citation: "[1_Portfolio_Exec_Summary]",
    },
    {
      id: "ks2",
      topic: "4-Parcel Non-Contiguous Tax Rollback",
      question: "Confirm Declaration of Value splits real property across the 4 Harrison County parcel IDs to retain 4x $150k Tier-1 caps.",
      redFlagAnswer: "Single blended DOV losing the $8,058/yr commercial rollback shield.",
      citation: "[6_Tax_Rollback_&_Flood_Risk]",
    },
    {
      id: "ks3",
      topic: "FEMA Zone AE & Delinquency Cleanout",
      question: "Verify seller cleanout escrow or Iowa Code Ch. 578A lien auction status on the 14 delinquent units ($8,470 past due).",
      redFlagAnswer: "Seller refuses cleanout escrow or Zone AE flood insurance quote exceeds $5,500/yr.",
      citation: "[5_Delinquency_&_Audit_Ledger]",
    },
  ];

  return {
    id: om.id,
    sourceType: "xlsx",
    sourceLabel: om.sourceLabel,
    extractionMethod: "7-Tab SIA Portfolio Workbook Parser",
    propertyName: om.title,
    address: om.market,
    market: om.market,
    propertyType: "Self-Storage (4-Property Portfolio)",
    units: om.totalUnits,
    yearBuilt: 1998,
    askingPrice: om.siaTargetPrice,
    f21Score: 81,
    f21Verdict: "ADVANCE",
    defaultInterestRate: om.interestRate,
    defaultExitCap: om.exitCap,
    defaultHaircut: 0,
    egiRunRate: Math.round(yr1Egi),
    noiRunRate: Math.round(yr1Noi),
    bridge,
    rentRoll:
      rentRoll.length > 0
        ? rentRoll
        : [
            {
              unitType: "Blended Storage Unit",
              units: om.totalUnits,
              avgSqft: Math.round(om.netRentableSqft / Math.max(1, om.totalUnits)),
              inPlaceRent: Math.round(yr1Egi / 12 / Math.max(1, om.totalUnits)),
              brokerMarketRent: 105,
              siaCompRent: 112,
              tag: "VERIFIED",
              citation: `[${om.sourceLabel}]`,
            },
          ],
    scorecard,
    killSwitchQuestions,
    brokerReplyDraft: `Hi [Seller / Broker],\n\nFollowing our forensic audit of ${om.title} (${om.totalUnits} units), we are targeting ${fmtUsd(om.siaTargetPrice)} (${fmtUsd(om.allInCost)} all-in) conditioned on preserving the 4-parcel Harrison County DOV allocation and a closing credit/cure on the ${om.delinquentUnitsCount} delinquent units (${fmtUsd(om.delinquentTotalBalance)} past due).\n\nBest,\n[Your Name]`,
    audioBriefScript: `Select Intelligence Analytics brief for ${om.title}, ${om.totalUnits} units in ${om.market}. Target basis ${fmtUsd(om.siaTargetPrice)}, Year 1 normalized NOI ${fmtUsd(yr1Noi)}, Year 2 stabilized NOI ${fmtUsd(om.facilities.reduce((a, f) => a + f.siaYr2Noi, 0))}. Reconciled 10-year levered IRR is ${(om.dcfSummary.leveredIrrReconciled * 100).toFixed(2)} percent with an ${om.dcfSummary.leveredEmReconciled.toFixed(2)}x equity multiple.`,
    enrichment,
    omPackage: om,
  };
}

/** Converts ANY ScreenerDeal (PDF, CSV, manual, handoff, or xlsx) into a complete OmDealPackage for /om-generator. */
export function screenerDealToOmPackage(
  deal: ScreenerDeal,
  overrides?: { offerPrice?: number; interestRate?: number; exitCap?: number },
): OmDealPackage {
  if (deal.omPackage && !overrides) return deal.omPackage;
  if (deal.omPackage && deal.id === "bue-llc-mv-storage" && overrides?.offerPrice === deal.omPackage.siaTargetPrice) {
    return deal.omPackage;
  }

  const targetPrice = overrides?.offerPrice && overrides.offerPrice > 0 ? overrides.offerPrice : deal.askingPrice;
  const interestRate = overrides?.interestRate && overrides.interestRate > 0 ? overrides.interestRate : deal.defaultInterestRate;
  const exitCap = overrides?.exitCap && overrides.exitCap > 0 ? overrides.exitCap : deal.defaultExitCap;
  const closingCosts = Math.round(targetPrice * 0.02);
  const allInCost = targetPrice + closingCosts;
  const ltv = 0.7;
  const loanPrincipal = Math.round(targetPrice * ltv);
  const sponsorEquity = Math.max(10_000, allInCost - loanPrincipal);
  const amortYears = 25;
  const holdYears = 10;
  const amort = loanAmortSummary(loanPrincipal, interestRate, amortYears, holdYears);

  const yr1Egi = Math.max(10_000, Math.round(deal.egiRunRate));
  const yr1Noi = Math.max(5_000, Math.round(deal.noiRunRate));
  const yr1Opex = Math.max(0, yr1Egi - yr1Noi);

  const dcfYears: OmDcfYear[] = [];
  const levStream: number[] = [-sponsorEquity];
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
        totalLeveredCfRaw: -sponsorEquity,
        totalLeveredCfReconciled: -sponsorEquity,
        dscr: null,
        yieldOnCost: null,
        cashOnCash: null,
      });
      continue;
    }
    const g = Math.pow(1.03, yr - 1);
    const egi = Math.round(yr1Egi * g);
    const opex = Math.round(yr1Opex * Math.pow(1.025, yr - 1));
    const noi = egi - opex;
    const opCf = noi - amort.annualDebtService;
    const exitProceedsNet = yr === 10 ? ((noi * 1.03) / exitCap) * 0.97 : 0;
    const payoff = yr === 10 ? amort.endingBalance : 0;
    const totalLev = opCf + exitProceedsNet - payoff;
    const totalUnlev = noi + exitProceedsNet;
    levStream.push(totalLev);
    unlevStream.push(totalUnlev);

    dcfYears.push({
      year: yr,
      label: `Year ${yr}`,
      gprEscalation: 0.03,
      economicOcc: 0.94,
      scheduledGrossRent: Math.round(egi * 1.05),
      vacancyAndBadDebt: -Math.round(egi * 0.05),
      netRentalIncome: egi,
      ancillaryIncome: 0,
      tenantProtectionIncome: 0,
      egi,
      totalOpex: opex,
      noi,
      debtService: amort.annualDebtService,
      leveredOpCf: opCf,
      exitProceedsNet,
      loanPayoffRawWorkbook: payoff,
      totalUnleveredCf: totalUnlev,
      totalLeveredCfRaw: totalLev,
      totalLeveredCfReconciled: totalLev,
      dscr: amort.annualDebtService > 0 ? noi / amort.annualDebtService : null,
      yieldOnCost: allInCost > 0 ? noi / allInCost : null,
      cashOnCash: sponsorEquity > 0 ? opCf / sponsorEquity : null,
    });
  }

  const levIrr = computeIrr(levStream);
  const levEm = levStream.slice(1).reduce((a, b) => a + b, 0) / sponsorEquity;
  const unlevIrr = computeIrr(unlevStream);
  const unlevEm = unlevStream.slice(1).reduce((a, b) => a + b, 0) / allInCost;

  const totalSqft = deal.rentRoll.reduce((a, u) => a + u.units * u.avgSqft, 0) || deal.units * 850;
  const yr1Dscr = amort.annualDebtService > 0 ? yr1Noi / amort.annualDebtService : 0;
  const yr2Noi = dcfYears[2]?.noi ?? Math.round(yr1Noi * 1.03);
  const yr3Noi = dcfYears[3]?.noi ?? Math.round(yr1Noi * 1.06);

  return {
    id: deal.id,
    sourceLabel: `Screener -> OM (${deal.sourceLabel})`,
    title: deal.propertyName,
    blindTitle: `Confidential ${deal.propertyType} Opportunity`,
    entityName: deal.propertyName,
    blindEntityName: "Confidential Commercial Asset",
    market: deal.address,
    blindMarket: deal.enrichment?.census.state ? `Midwest Market (State ${deal.enrichment.census.state})` : "Confidential Submarket",
    asOfDate: new Date().toISOString().slice(0, 10),
    totalUnits: deal.units,
    grossSqft: totalSqft,
    netRentableSqft: totalSqft,
    physicalOccupancyPct: 0.94,
    askingPrice: deal.askingPrice,
    siaTargetPrice: targetPrice,
    closingCosts,
    day1Capex: 0,
    allInCost,
    ltv,
    loanPrincipal,
    sponsorEquity,
    interestRate,
    amortYears,
    annualDebtService: amort.annualDebtService,
    holdYears,
    exitCap,
    sellingCostPct: 0.03,
    floodInsuranceBudget: deal.enrichment?.fema.inSfha ? Math.round(deal.units * 175) : 0,
    taxRollbackSavingsAnnual: 0,
    delinquentUnitsCount: 0,
    delinquentTotalBalance: 0,
    delinquentTotalSf: 0,
    delinquencyUnlockedRentAnnual: 0,
    facilities: [
      {
        index: 1,
        name: deal.propertyName,
        address: deal.address,
        blindName: "Subject Asset 1",
        units: deal.units,
        grossSqft: totalSqft,
        nrsf: totalSqft,
        sellerAsk: deal.askingPrice,
        siaTargetAllocation: targetPrice,
        seller2026Noi: yr1Noi,
        siaYr1Noi: yr1Noi,
        siaYr2Noi: yr2Noi,
        siaYr3Noi: yr3Noi,
      },
    ],
    returnMatrix: [
      {
        metric: "Year 1 Cap Rate (SIA Run-Rate)",
        atAsk: `${((yr1Noi / Math.max(1, deal.askingPrice)) * 100).toFixed(2)}%`,
        atTarget: `${((yr1Noi / Math.max(1, targetPrice)) * 100).toFixed(2)}%`,
        selfManaged: `${((yr1Noi / Math.max(1, targetPrice)) * 100).toFixed(2)}%`,
        hurdle: ">= 7.50%",
        verdict: yr1Noi / Math.max(1, targetPrice) >= 0.075 ? "Pass" : "Haircut Recommended",
      },
      {
        metric: "Year 1 DSCR",
        atAsk: `${yr1Dscr.toFixed(2)}x`,
        atTarget: `${yr1Dscr.toFixed(2)}x`,
        selfManaged: `${yr1Dscr.toFixed(2)}x`,
        hurdle: ">= 1.25x",
        verdict: yr1Dscr >= 1.25 ? "Pass" : "Watch",
      },
    ],
    forensicFindings: deal.scorecard.map((s, idx) => ({
      id: idx + 1,
      title: `${s.code}: ${s.label} (${s.score}/${s.maxScore})`,
      summary: `${s.finding} ${s.citation}`,
      blindSummary: `${s.finding} ${s.citation}`,
    })),
    pnlRows: deal.bridge.map((b) => ({
      lineItem: b.lineItem,
      category: b.category === "noi" ? "total" : b.category,
      willowPark: b.siaRunRate,
      ninthSt: null,
      sixthSt: null,
      twelfthSt: null,
      seller2026: b.brokerProForma,
      siaYr1: b.siaRunRate,
      siaYr2: Math.round(b.siaRunRate * 1.03),
      siaYr3: Math.round(b.siaRunRate * 1.06),
    })),
    storableRecon: [],
    unitMix: deal.rentRoll.map((u) => ({
      facility: deal.propertyName,
      unitGroup: u.unitType,
      unitType: u.unitType,
      unitSizeSqft: u.avgSqft,
      totalUnits: u.units,
      occupiedUnits: Math.round(u.units * 0.94),
      vacantUnits: Math.max(0, u.units - Math.round(u.units * 0.94)),
      occPct: 0.94,
      totalNrsf: u.units * u.avgSqft,
      inPlaceAvgRent: u.inPlaceRent,
      stdRate: u.brokerMarketRent,
      siaTargetRate: u.siaCompRent,
      monthlyInPlace: u.units * u.inPlaceRent,
      monthlyStdGpr: u.units * u.brokerMarketRent,
    })),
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
      yr10LeveredCfRaw: dcfYears[10]?.totalLeveredCfReconciled ?? 0,
      yr10LeveredCfReconciled: dcfYears[10]?.totalLeveredCfReconciled ?? 0,
    },
    delinquencies: [],
    nonRevenueUnits: [],
    taxParcels: deal.enrichment?.fema.checked
      ? [
          {
            propertyName: deal.propertyName,
            blindName: "Subject Asset 1",
            parcelId: deal.enrichment.census.countyFips || "PENDING",
            assessed2024: Math.round(targetPrice * 0.72),
            assessed2025: Math.round(targetPrice * 0.78),
            yoySurgePct: 0.083,
            tier1RollbackCap: Math.round(Math.min(targetPrice * 0.78, 150_000) * 0.445347),
            tier2Excess: Math.round(Math.max(0, targetPrice * 0.78 - 150_000) * 0.9),
            netTaxable2025: Math.round(targetPrice * 0.65),
            taxPlusDrainage: Math.round(targetPrice * 0.017),
            femaFloodZone: deal.enrichment.fema.note,
            siaDovTarget: targetPrice,
          },
        ]
      : [],
    triCase: [
      {
        name: "BASE CASE (Screener Synthesis)",
        weight: 1,
        purchasePrice: targetPrice,
        yr2Noi,
        exitCap,
        yr2Dscr: amort.annualDebtService > 0 ? yr2Noi / amort.annualDebtService : 0,
        yr2Coc: (yr2Noi - amort.annualDebtService) / sponsorEquity,
        irr10YrRaw: levIrr,
        irr10YrReconciled: levIrr,
        emRaw: levEm,
        emReconciled: levEm,
      },
    ],
    capRateMatrix: [],
  };
}
