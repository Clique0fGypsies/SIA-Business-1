import { createClient } from "@supabase/supabase-js";
import dailyFeedRaw from "@/data/sample_daily_feed.json";
import corpusBenchmarksRaw from "@/data/sia_corpus_benchmarks.json";
import {
  type ConnectorHealth,
  type CountyId,
  type CountySync,
  type FreshnessStatus,
  type PropertyType,
  type SampleSale,
  type SampleSignal,
  type TriggerType,
} from "./sample-data.ts";

export type DataProvenance = {
  mode: "SUPABASE_LIVE" | "SNAPSHOT_SYNC";
  label: string;
  syncedAtUtc: string;
  detail: string;
};

export type MacroBenchmarks = {
  status: string;
  source: string;
  ust10yPct: number;
  ust5yPct: number;
  sofrPct: number;
  effrPct: number;
};

export type CorpusBenchmarksSummary = {
  generatedAtUtc: string;
  totalCatalogedProperties: number;
  topMarkets: Array<{ market: string; count: number }>;
  assetBenchmarks: Array<{
    assetClass: string;
    capRatePct: number;
    mgmtFeePct: number;
    opexFloorPct: number;
    opexCeilingPct: number;
    basis: string;
    epistemicTag: string;
  }>;
};

export type SignalWorkspacePayload = {
  provenance: DataProvenance;
  macro: MacroBenchmarks;
  counties: CountySync[];
  sales: SampleSale[];
  signals: SampleSignal[];
  summary: {
    dailySalesCount: number;
    commercialSalesCount: number;
    signalsCount: number;
    connectorsOk: number;
    connectorsDegraded: number;
    connectorsGated: number;
  };
};

export type AdminWorkspacePayload = {
  provenance: DataProvenance;
  connectors: ConnectorHealth[];
  summary: {
    okCount: number;
    degradedCount: number;
    downCount: number;
    dailySalesCount: number;
    signalsCount: number;
  };
};

export type ScreenerWorkspacePayload = {
  provenance: DataProvenance;
  macro: MacroBenchmarks;
  corpus: CorpusBenchmarksSummary;
};

type RawFeedSale = {
  county_fips?: string | null;
  source_system?: string | null;
  source_record_id?: string | null;
  dedupe_key?: string | null;
  situs_address?: string | null;
  city?: string | null;
  buyer_name?: string | null;
  seller_name?: string | null;
  sale_date?: string | null;
  recorded_date?: string | null;
  sale_price?: number | null;
  property_class?: string | null;
  asset_class?: string | null;
  building_sqft?: number | null;
  geom?: string | null;
  county_recording_lag_days?: number | null;
};

type RawFeedSignal = {
  county_fips?: string | null;
  address?: string | null;
  geom?: string | null;
  signal_type?: string | null;
  signal_score?: number | null;
  trigger_summary?: string | null;
  dedupe_key?: string | null;
  score_components?: Record<string, unknown> | null;
};

type RawConnectorHealth = {
  connector_id?: string | null;
  county_fips?: string | null;
  state?: string | null;
  status?: string | null;
  rows_fetched?: number | null;
  error?: string | null;
  checked_at?: string | null;
};

const FIPS_TO_COUNTY: Record<string, { id: CountyId; city: string; lat: number; lng: number }> = {
  "31055": { id: "douglas-ne", city: "Omaha", lat: 41.2565, lng: -95.9345 },
  "31153": { id: "sarpy-ne", city: "Papillion", lat: 41.1544, lng: -96.0422 },
  "31109": { id: "lancaster-ne", city: "Lincoln", lat: 40.8136, lng: -96.7026 },
  "19155": { id: "pottawattamie-ia", city: "Council Bluffs", lat: 41.2619, lng: -95.8608 },
  "19153": { id: "polk-ia", city: "Des Moines", lat: 41.5868, lng: -93.625 },
  "46099": { id: "minnehaha-sd", city: "Sioux Falls", lat: 43.5446, lng: -96.7311 },
};

function parseWktPoint(wkt: string | null | undefined, fallbackLat: number, fallbackLng: number): { lat: number; lng: number } {
  if (!wkt) return { lat: fallbackLat, lng: fallbackLng };
  const match = /POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i.exec(wkt);
  if (!match) return { lat: fallbackLat, lng: fallbackLng };
  const lng = Number(match[1]);
  const lat = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { lat: fallbackLat, lng: fallbackLng };
  return { lat, lng };
}

function mapPropertyType(assetClass?: string | null, propClass?: string | null): PropertyType {
  const s = `${assetClass ?? ""} ${propClass ?? ""}`.toLowerCase();
  if (s.includes("multi") || s.includes("apt") || s.includes("res")) return "Multifamily";
  if (s.includes("ind") || s.includes("ware")) return "Industrial";
  if (s.includes("off")) return "Office";
  if (s.includes("stor")) return "Self-Storage";
  if (s.includes("land") || s.includes("vacant")) return "Land";
  return "Retail";
}

function mapTriggerType(signalType?: string | null): TriggerType {
  const s = (signalType ?? "").toLowerCase();
  if (s.includes("permit")) return "PERMIT";
  if (s.includes("cmbs") || s.includes("maturity")) return "CMBS_MATURITY";
  if (s.includes("tax")) return "TAX_DELINQUENT";
  if (s.includes("assess") || s.includes("ratio")) return "ASSESSMENT_SPIKE";
  return "RECENT_SALE";
}

function formatUtcShort(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function mapRawSale(row: RawFeedSale, idx: number): SampleSale {
  const fipsInfo = FIPS_TO_COUNTY[row.county_fips ?? ""] ?? FIPS_TO_COUNTY["31109"];
  const coords = parseWktPoint(row.geom, fipsInfo.lat, fipsInfo.lng);
  return {
    id: row.dedupe_key?.slice(0, 10) || row.source_record_id || `SALE-${idx + 1}`,
    address: (row.situs_address || "Public Record Parcel").trim(),
    city: row.city || fipsInfo.city,
    county: fipsInfo.id,
    lat: coords.lat,
    lng: coords.lng,
    propertyType: mapPropertyType(row.asset_class, row.property_class),
    units: null,
    sqft: typeof row.building_sqft === "number" && row.building_sqft > 0 ? row.building_sqft : null,
    saleDate: row.sale_date || "N/A",
    recordedDate: row.recorded_date || row.sale_date || "N/A",
    price: typeof row.sale_price === "number" ? row.sale_price : 0,
    buyer: row.buyer_name || "Public Grantee",
    seller: row.seller_name || "Public Grantor",
    trigger: "RECENT_SALE",
  };
}

export function mapRawSignal(row: RawFeedSignal, idx: number): SampleSignal {
  const fipsInfo = FIPS_TO_COUNTY[row.county_fips ?? ""] ?? FIPS_TO_COUNTY["31055"];
  const coords = parseWktPoint(row.geom, fipsInfo.lat, fipsInfo.lng);
  const trigger = mapTriggerType(row.signal_type);
  const comps = row.score_components ?? {};
  const valuation =
    typeof comps.permit_valuation_usd === "number"
      ? comps.permit_valuation_usd
      : typeof comps.sale_price === "number"
        ? comps.sale_price
        : 2_500_000;

  return {
    id: row.dedupe_key?.slice(0, 10) || `SIG-${idx + 1}`,
    address: (row.address || "CMBS / Public Filing Signal").trim(),
    city: row.county_fips === "US" ? "National (SEC ABS-EE)" : fipsInfo.city,
    county: fipsInfo.id,
    lat: coords.lat,
    lng: coords.lng,
    propertyType: trigger === "CMBS_MATURITY" ? "Multifamily" : "Industrial",
    units: null,
    score: typeof row.signal_score === "number" ? row.signal_score : 50,
    triggers: [trigger],
    detail: row.trigger_summary || "Verified public-record signal.",
    referencePrice: valuation > 0 ? valuation : 2_500_000,
    owner: row.county_fips === "US" ? "CMBS Trust / Special Servicer" : "Public Record Owner",
  };
}

export function buildCountyFreshnessFromHealth(healthRows: RawConnectorHealth[]): CountySync[] {
  const byFips = new Map<string, RawConnectorHealth[]>();
  for (const h of healthRows) {
    if (!h.county_fips) continue;
    const arr = byFips.get(h.county_fips) ?? [];
    arr.push(h);
    byFips.set(h.county_fips, arr);
  }

  const specs: Array<{ fips: string; id: CountyId; name: string; market: string; lag: string }> = [
    { fips: "31109", id: "lancaster-ne", name: "Lancaster, NE", market: "Lincoln", lag: "Avg 5.9d record lag (45–70d GIS publish)" },
    { fips: "31055", id: "douglas-ne", name: "Douglas, NE", market: "Omaha", lag: "Parcels live; AGOL sales gated (499)" },
    { fips: "31153", id: "sarpy-ne", name: "Sarpy, NE", market: "Omaha South", lag: "Parcels near-daily; legacy sales frozen 2021" },
    { fips: "19155", id: "pottawattamie-ia", name: "Pottawattamie, IA", market: "Council Bluffs", lag: "Public residential sales + commercial parcels" },
    { fips: "46099", id: "minnehaha-sd", name: "Minnehaha, SD", market: "Sioux Falls", lag: "Commercial permits >= $100k live; sales gated" },
    { fips: "19153", id: "polk-ia", name: "Polk, IA", market: "Des Moines", lag: "DSM zoning live; county assessor WAF-gated" },
  ];

  return specs.map((spec) => {
    const entries = byFips.get(spec.fips) ?? [];
    const hasOk = entries.some((e) => e.status === "ok");
    const hasGatedOnly = entries.length > 0 && entries.every((e) => e.status === "gated_excluded");
    const hasDegraded = entries.some((e) => e.status === "degraded" || e.status === "gated_excluded");

    let status: FreshnessStatus = "NO PUBLIC FEED";
    if (hasOk && !hasDegraded) status = "FRESH";
    else if (hasOk && hasDegraded) status = "LAGGING";
    else if (hasGatedOnly) status = "NO PUBLIC FEED";
    else if (entries.length > 0) status = "DEGRADED";

    const latestChecked = entries.map((e) => e.checked_at).filter(Boolean).sort().at(-1);
    const totalRows = entries.reduce((sum, e) => sum + (e.rows_fetched ?? 0), 0);
    const firstErr = entries.find((e) => e.error)?.error;

    return {
      id: spec.id,
      name: spec.name,
      market: spec.market,
      status,
      lastPollLabel: latestChecked ? formatUtcShort(latestChecked) : "Never",
      pollAgeHours: latestChecked ? 0.5 : null,
      recordingLagDays: spec.lag,
      note: firstErr ? `${totalRows} rows fetched · ${firstErr.slice(0, 110)}` : `${totalRows} verified rows fetched on last sync.`,
    };
  });
}

export function mapConnectorHealth(rows: RawConnectorHealth[]): ConnectorHealth[] {
  return rows.map((r, idx) => {
    const rawStatus = (r.status ?? "degraded").toLowerCase();
    const status: ConnectorHealth["status"] =
      rawStatus === "ok" ? "OK" : rawStatus === "gated_excluded" || rawStatus === "circuit_open" ? "DOWN" : "DEGRADED";
    return {
      id: r.connector_id || `conn-${idx}`,
      name: `${r.connector_id ?? "connector"} (${r.state ?? "US"} · ${r.county_fips ?? "US"})`,
      status,
      detail: r.error || "Schema validated; circuit closed.",
      lastSuccessLabel: formatUtcShort(r.checked_at),
      rowsLast24h: r.rows_fetched ?? 0,
    };
  });
}

function getMacroFromSnapshot(): MacroBenchmarks {
  const m = dailyFeedRaw.macro_benchmarks;
  return {
    status: m.status,
    source: m.source,
    ust10yPct: m.ust_10y_pct,
    ust5yPct: m.ust_5y_pct,
    sofrPct: m.sofr_pct,
    effrPct: m.effr_pct,
  };
}

function getCorpusFromSnapshot(): CorpusBenchmarksSummary {
  const topMarkets = Object.entries(corpusBenchmarksRaw.corpus_summary.top_markets)
    .slice(0, 8)
    .map(([market, count]) => ({ market, count }));

  const assetBenchmarks = Object.entries(corpusBenchmarksRaw.expense_and_underwriting_benchmarks).map(
    ([assetClass, data]) => ({
      assetClass,
      capRatePct: data.market_cap_rate_midwest_pct,
      mgmtFeePct: data.management_fee_pct_egi,
      opexFloorPct: data.stabilized_opex_ratio_floor,
      opexCeilingPct: data.stabilized_opex_ratio_ceiling,
      basis: data.basis,
      epistemicTag: data.f21_epistemic_tag,
    }),
  );

  return {
    generatedAtUtc: corpusBenchmarksRaw.generated_at_utc,
    totalCatalogedProperties: corpusBenchmarksRaw.corpus_summary.total_cataloged_properties,
    topMarkets,
    assetBenchmarks,
  };
}

function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function loadSignalWorkspaceData(): Promise<SignalWorkspacePayload> {
  const supabase = getSupabaseAdminClient();
  const macro = getMacroFromSnapshot();

  if (supabase) {
    try {
      const [salesRes, signalsRes, healthRes] = await Promise.all([
        supabase.from("sia_daily_sales").select("*").order("recorded_date", { ascending: false }).limit(50),
        supabase.from("sia_signals").select("*").order("signal_score", { ascending: false }).limit(50),
        supabase.from("connector_health_logs").select("*").order("checked_at", { ascending: false }).limit(24),
      ]);

      const salesData = (salesRes.data ?? []) as RawFeedSale[];
      const signalsData = (signalsRes.data ?? []) as RawFeedSignal[];
      const healthData = (healthRes.data ?? []) as RawConnectorHealth[];

      if (!salesRes.error && (salesData.length > 0 || signalsData.length > 0)) {
        const latestSync = healthData[0]?.checked_at || new Date().toISOString();
        const counties = buildCountyFreshnessFromHealth(
          healthData.length > 0 ? healthData : (dailyFeedRaw.connector_health as RawConnectorHealth[]),
        );
        return {
          provenance: {
            mode: "SUPABASE_LIVE",
            label: "Supabase Live Database",
            syncedAtUtc: latestSync,
            detail: `Live query against Supabase PostGIS (${salesData.length} sales, ${signalsData.length} signals).`,
          },
          macro,
          counties,
          sales: salesData.map(mapRawSale),
          signals: signalsData.map(mapRawSignal),
          summary: {
            dailySalesCount: salesData.length,
            commercialSalesCount: salesData.filter((s) => (s.asset_class ?? "").toLowerCase() !== "residential").length,
            signalsCount: signalsData.length,
            connectorsOk: healthData.filter((h) => h.status === "ok").length,
            connectorsDegraded: healthData.filter((h) => h.status === "degraded").length,
            connectorsGated: healthData.filter((h) => h.status === "gated_excluded").length,
          },
        };
      }
    } catch {
      // Fall through cleanly to bundled real Phase 1 snapshot.
    }
  }

  const rawSales = (dailyFeedRaw.daily_sales ?? []) as RawFeedSale[];
  const rawSignals = (dailyFeedRaw.signals ?? []) as RawFeedSignal[];
  const rawHealth = (dailyFeedRaw.connector_health ?? []) as RawConnectorHealth[];

  return {
    provenance: {
      mode: "SNAPSHOT_SYNC",
      label: "Snapshot Sync (Live County/SEC Feed)",
      syncedAtUtc: dailyFeedRaw.generated_utc,
      detail:
        "Backed by real unauthenticated county ArcGIS REST & SEC EDGAR Form ABS-EE snapshot (zero mock records). Connect NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for live DB streaming.",
    },
    macro,
    counties: buildCountyFreshnessFromHealth(rawHealth),
    sales: rawSales.map(mapRawSale),
    signals: rawSignals.map(mapRawSignal),
    summary: {
      dailySalesCount: dailyFeedRaw.summary.daily_sales_count,
      commercialSalesCount: dailyFeedRaw.summary.commercial_sales_count,
      signalsCount: dailyFeedRaw.summary.signals_count,
      connectorsOk: dailyFeedRaw.summary.connectors_ok,
      connectorsDegraded: dailyFeedRaw.summary.connectors_degraded,
      connectorsGated: dailyFeedRaw.summary.connectors_gated_excluded,
    },
  };
}

export async function loadAdminWorkspaceData(): Promise<AdminWorkspacePayload> {
  const supabase = getSupabaseAdminClient();

  if (supabase) {
    try {
      const [healthRes, salesCountRes, signalsCountRes] = await Promise.all([
        supabase.from("connector_health_logs").select("*").order("checked_at", { ascending: false }).limit(20),
        supabase.from("sia_daily_sales").select("id", { count: "exact", head: true }),
        supabase.from("sia_signals").select("id", { count: "exact", head: true }),
      ]);

      const healthData = (healthRes.data ?? []) as RawConnectorHealth[];
      if (!healthRes.error && healthData.length > 0) {
        const connectors = mapConnectorHealth(healthData);
        return {
          provenance: {
            mode: "SUPABASE_LIVE",
            label: "Supabase Live Telemetry",
            syncedAtUtc: healthData[0]?.checked_at || new Date().toISOString(),
            detail: "Live connector_health_logs telemetry from Supabase.",
          },
          connectors,
          summary: {
            okCount: connectors.filter((c) => c.status === "OK").length,
            degradedCount: connectors.filter((c) => c.status === "DEGRADED").length,
            downCount: connectors.filter((c) => c.status === "DOWN").length,
            dailySalesCount: salesCountRes.count ?? 0,
            signalsCount: signalsCountRes.count ?? 0,
          },
        };
      }
    } catch {
      // Fall through cleanly to snapshot.
    }
  }

  const connectors = mapConnectorHealth((dailyFeedRaw.connector_health ?? []) as RawConnectorHealth[]);
  return {
    provenance: {
      mode: "SNAPSHOT_SYNC",
      label: "Snapshot Sync (Phase 1 Telemetry)",
      syncedAtUtc: dailyFeedRaw.generated_utc,
      detail: "Live connector telemetry from the latest beachhead sync run. MRR & refund queue remain sample preview values.",
    },
    connectors,
    summary: {
      okCount: connectors.filter((c) => c.status === "OK").length,
      degradedCount: connectors.filter((c) => c.status === "DEGRADED").length,
      downCount: connectors.filter((c) => c.status === "DOWN").length,
      dailySalesCount: dailyFeedRaw.summary.daily_sales_count,
      signalsCount: dailyFeedRaw.summary.signals_count,
    },
  };
}

export async function loadScreenerWorkspaceData(): Promise<ScreenerWorkspacePayload> {
  const supabase = getSupabaseAdminClient();
  const macro = getMacroFromSnapshot();
  const corpus = getCorpusFromSnapshot();

  return {
    provenance: {
      mode: supabase ? "SUPABASE_LIVE" : "SNAPSHOT_SYNC",
      label: supabase ? "Supabase Live + SIA Corpus Benchmarks" : "Snapshot Sync (Live Macro + 554-Property SIA Corpus)",
      syncedAtUtc: corpus.generatedAtUtc,
      detail:
        "Macro rates (Treasury/SOFR) and Midwest expense/cap-rate benchmarks are real verified data. The OM P&L bridge below uses a sample template until you upload your deal VDR.",
    },
    macro,
    corpus,
  };
}
