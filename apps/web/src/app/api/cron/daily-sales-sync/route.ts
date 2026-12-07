import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  buildCountyFreshnessFromHealth,
  mapConnectorHealth,
  mapRawSale,
  mapRawSignal,
} from "@/lib/live-data";
import { writeOpsState } from "@/lib/workspace-store";

export const runtime = "nodejs";
export const maxDuration = 60;

const LANCASTER_SALES_URL =
  "https://gis.lincoln.ne.gov/public/rest/services/Assessor/PropertySales/MapServer/0/query";
const SIOUX_FALLS_PERMITS_URL =
  "https://gis.siouxfalls.gov/arcgis/rest/services/Data/Community/MapServer/3/query";
const SEC_ABSEE_URL =
  'https://efts.sec.gov/LATEST/search-index?forms=ABS-EE&q=%22commercial+mortgage%22&dateRange=custom&startdt=2026-01-01';

function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex").slice(0, 32);
}

function epochMsToIsoDate(ms: unknown): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

type ArcGisFeature = {
  attributes?: Record<string, unknown>;
  geometry?: { x?: number; y?: number };
};

async function pollLancasterCommercialSales() {
  const started = Date.now();
  const params = new URLSearchParams({
    where: "PropType = 'Com' AND SalePrice >= 250000",
    outFields: "PID,InstNum,SalePrice,SaleDate,RecordedDate,PropType,SiteAddress,Grantor,Grantee,AssdValue",
    orderByFields: "RecordedDate DESC",
    resultRecordCount: "15",
    outSR: "4326",
    f: "json",
  });

  const res = await fetch(`${LANCASTER_SALES_URL}?${params.toString()}`, {
    headers: { "User-Agent": "SelectIntelligenceAnalytics/1.0 (contact@selectintelligenceanalytics.com)" },
    cache: "no-store",
  });
  const latencyMs = Date.now() - started;

  if (!res.ok) {
    return {
      sales: [],
      health: {
        connector_id: "lancaster_ne_sales",
        county_fips: "31109",
        state: "NE",
        status: "degraded",
        circuit_state: "open",
        rows_fetched: 0,
        expected_fields: ["PID", "InstNum", "SalePrice", "SaleDate", "RecordedDate"],
        missing_fields: [],
        http_status: res.status,
        latency_ms: latencyMs,
        error: `HTTP ${res.status}`,
        checked_at: new Date().toISOString(),
      },
    };
  }

  const json = (await res.json()) as { features?: ArcGisFeature[] };
  const features = json.features ?? [];
  const nowIso = new Date().toISOString();

  const sales = features.map((f) => {
    const a = f.attributes ?? {};
    const instNum = String(a.InstNum ?? a.PID ?? Math.random());
    const saleDate = epochMsToIsoDate(a.SaleDate);
    const recordedDate = epochMsToIsoDate(a.RecordedDate);
    let lagDays: number | null = null;
    if (saleDate && recordedDate) {
      lagDays = Math.max(
        0,
        Math.round((new Date(recordedDate).getTime() - new Date(saleDate).getTime()) / 86_400_000),
      );
    }
    const geom =
      typeof f.geometry?.x === "number" && typeof f.geometry?.y === "number"
        ? `SRID=4326;POINT(${f.geometry.x.toFixed(6)} ${f.geometry.y.toFixed(6)})`
        : null;

    return {
      county_fips: "31109",
      state_code: "NE",
      source_system: "lancaster_ne_sales",
      source_record_id: instNum,
      dedupe_key: sha256Hex(`31109|lancaster_ne_sales|${instNum}`),
      parcel_id: a.PID ? String(a.PID) : null,
      situs_address: a.SiteAddress ? String(a.SiteAddress).trim() : "Lancaster Commercial Parcel",
      city: "Lincoln",
      buyer_name: a.Grantee ? String(a.Grantee).trim() : null,
      seller_name: a.Grantor ? String(a.Grantor).trim() : null,
      sale_date: saleDate,
      recorded_date: recordedDate,
      sale_price: typeof a.SalePrice === "number" ? a.SalePrice : null,
      property_class: a.PropType ? String(a.PropType) : "Com",
      asset_class: "Commercial",
      geom,
      county_recording_lag_days: lagDays,
      last_synced_at: nowIso,
      source_url: LANCASTER_SALES_URL,
      raw: a,
      epistemic_tag: "VERIFIED",
      is_arms_length: true,
    };
  });

  return {
    sales,
    health: {
      connector_id: "lancaster_ne_sales",
      county_fips: "31109",
      state: "NE",
      status: "ok",
      circuit_state: "closed",
      rows_fetched: sales.length,
      expected_fields: ["PID", "InstNum", "SalePrice", "SaleDate", "RecordedDate"],
      missing_fields: [],
      http_status: 200,
      latency_ms: latencyMs,
      error: null,
      checked_at: nowIso,
    },
  };
}

async function pollSiouxFallsPermits() {
  const started = Date.now();
  const params = new URLSearchParams({
    where: "VALUATION >= 100000",
    outFields: "PERMITNUM,ADDRESS,VALUATION,WORKCLASS,ISSUEDATE",
    orderByFields: "ISSUEDATE DESC",
    resultRecordCount: "10",
    outSR: "4326",
    f: "json",
  });

  const res = await fetch(`${SIOUX_FALLS_PERMITS_URL}?${params.toString()}`, {
    headers: { "User-Agent": "SelectIntelligenceAnalytics/1.0 (contact@selectintelligenceanalytics.com)" },
    cache: "no-store",
  });
  const latencyMs = Date.now() - started;
  const nowIso = new Date().toISOString();

  if (!res.ok) {
    return {
      signals: [],
      health: {
        connector_id: "minnehaha_sd_permits",
        county_fips: "46099",
        state: "SD",
        status: "degraded",
        circuit_state: "open",
        rows_fetched: 0,
        expected_fields: ["PERMITNUM", "ADDRESS", "VALUATION", "ISSUEDATE"],
        missing_fields: [],
        http_status: res.status,
        latency_ms: latencyMs,
        error: `HTTP ${res.status}`,
        checked_at: nowIso,
      },
    };
  }

  const json = (await res.json()) as { features?: ArcGisFeature[] };
  const features = json.features ?? [];

  const signals = features.map((f) => {
    const a = f.attributes ?? {};
    const permitNum = String(a.PERMITNUM ?? Math.random());
    const valuation = typeof a.VALUATION === "number" ? a.VALUATION : 100_000;
    const issueDate = epochMsToIsoDate(a.ISSUEDATE) ?? nowIso.slice(0, 10);
    const address = a.ADDRESS ? `${String(a.ADDRESS).trim()}, Sioux Falls, SD` : "Sioux Falls, SD";
    const geom =
      typeof f.geometry?.x === "number" && typeof f.geometry?.y === "number"
        ? `SRID=4326;POINT(${f.geometry.x.toFixed(6)} ${f.geometry.y.toFixed(6)})`
        : null;

    return {
      county_fips: "46099",
      parcel_id: null,
      address,
      geom,
      signal_type: "permit",
      signal_score: valuation >= 1_000_000 ? 86 : 45,
      score_components: {
        permit_number: permitNum,
        permit_valuation_usd: valuation,
        workclass: a.WORKCLASS ?? null,
        issue_date: issueDate,
      },
      trigger_summary: `Sioux Falls Permit ${permitNum} ($${Math.round(valuation).toLocaleString()}, ${String(a.WORKCLASS ?? "Commercial")}) issued ${issueDate}`,
      source_url: SIOUX_FALLS_PERMITS_URL,
      detected_at: nowIso,
      dedupe_key: sha256Hex(`46099|permit|${permitNum}`),
    };
  });

  return {
    signals,
    health: {
      connector_id: "minnehaha_sd_permits",
      county_fips: "46099",
      state: "SD",
      status: "ok",
      circuit_state: "closed",
      rows_fetched: signals.length,
      expected_fields: ["PERMITNUM", "ADDRESS", "VALUATION", "ISSUEDATE"],
      missing_fields: [],
      http_status: 200,
      latency_ms: latencyMs,
      error: null,
      checked_at: nowIso,
    },
  };
}

async function pollSecAbsEe() {
  const started = Date.now();
  const res = await fetch(SEC_ABSEE_URL, {
    headers: { "User-Agent": "SelectIntelligenceAnalytics/1.0 contact@selectintelligenceanalytics.com" },
    cache: "no-store",
  });
  const latencyMs = Date.now() - started;
  const nowIso = new Date().toISOString();

  if (!res.ok) {
    return {
      signals: [],
      health: {
        connector_id: "sec_edgar_absee_cmbs",
        county_fips: "US",
        state: "US",
        status: "degraded",
        circuit_state: "open",
        rows_fetched: 0,
        expected_fields: ["hits"],
        missing_fields: [],
        http_status: res.status,
        latency_ms: latencyMs,
        error: `HTTP ${res.status}`,
        checked_at: nowIso,
      },
    };
  }

  const json = (await res.json()) as {
    hits?: { hits?: Array<{ _id?: string; _source?: { display_names?: string[]; file_date?: string } }> };
  };
  const hits = (json.hits?.hits ?? []).slice(0, 7);

  const signals = hits.map((h, idx) => {
    const id = h._id ?? String(Math.random());
    const name = h._source?.display_names?.[0] ?? "CMBS Conduit Trust";
    const fileDate = h._source?.file_date ?? nowIso.slice(0, 10);
    return {
      county_fips: "US",
      parcel_id: null,
      address: name,
      geom: null,
      signal_type: "cmbs_maturity",
      signal_score: idx < 2 ? 88 : 65,
      score_components: { sec_filing_id: id, file_date: fileDate },
      trigger_summary: `SEC EDGAR Form ABS-EE filing (${fileDate}) for ${name}`,
      source_url: SEC_ABSEE_URL,
      detected_at: nowIso,
      dedupe_key: sha256Hex(`US|cmbs_maturity|${id}`),
    };
  });

  return {
    signals,
    health: {
      connector_id: "sec_edgar_absee_cmbs",
      county_fips: "US",
      state: "US",
      status: "ok",
      circuit_state: "closed",
      rows_fetched: signals.length,
      expected_fields: ["hits"],
      missing_fields: [],
      http_status: 200,
      latency_ms: latencyMs,
      error: null,
      checked_at: nowIso,
    },
  };
}

function isSameOriginManualRequest(req: NextRequest): boolean {
  if (req.nextUrl.searchParams.get("manual") !== "1") return false;
  const host = req.headers.get("host");
  const referer = req.headers.get("referer");
  const origin = req.headers.get("origin");
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite === "same-origin") return true;
  if (host && referer && referer.includes(host)) return true;
  if (host && origin && origin.includes(host)) return true;
  return false;
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const isManualSameOrigin = isSameOriginManualRequest(req);
  if (cronSecret && !isManualSameOrigin) {
    const authHeader = req.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const [lancasterRes, siouxFallsRes, secRes] = await Promise.allSettled([
    pollLancasterCommercialSales(),
    pollSiouxFallsPermits(),
    pollSecAbsEe(),
  ]);

  const sales = lancasterRes.status === "fulfilled" ? lancasterRes.value.sales : [];
  const signals = [
    ...(siouxFallsRes.status === "fulfilled" ? siouxFallsRes.value.signals : []),
    ...(secRes.status === "fulfilled" ? secRes.value.signals : []),
  ];
  const healthLogs = [
    ...(lancasterRes.status === "fulfilled" ? [lancasterRes.value.health] : []),
    ...(siouxFallsRes.status === "fulfilled" ? [siouxFallsRes.value.health] : []),
    ...(secRes.status === "fulfilled" ? [secRes.value.health] : []),
  ];

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let supabaseUpserted = false;
  let supabaseErrors: string[] = [];

  if (supabaseUrl && serviceKey) {
    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const ops = await Promise.all([
      sales.length > 0
        ? supabase.from("sia_daily_sales").upsert(sales, { onConflict: "dedupe_key" })
        : Promise.resolve({ error: null }),
      signals.length > 0
        ? supabase.from("sia_signals").upsert(signals, { onConflict: "dedupe_key" })
        : Promise.resolve({ error: null }),
      healthLogs.length > 0
        ? supabase.from("connector_health_logs").insert(healthLogs)
        : Promise.resolve({ error: null }),
    ]);

    supabaseErrors = ops.map((o) => o.error?.message).filter((m): m is string => Boolean(m));
    supabaseUpserted = supabaseErrors.length === 0;
  }

  const ranAtUtc = new Date().toISOString();
  const opsUpdate = await writeOpsState({ lastManualSyncAt: ranAtUtc });

  const uiSales = sales.map((s, idx) => mapRawSale(s, idx));
  const uiSignals = signals.map((g, idx) => mapRawSignal(g, idx));
  const uiHealth = mapConnectorHealth(healthLogs);
  const uiCounties = buildCountyFreshnessFromHealth(healthLogs);

  const res = NextResponse.json({
    ok: true,
    brand: "Select Intelligence Analytics (SIA) — Signal",
    ranAtUtc,
    manualTrigger: isManualSameOrigin,
    supabaseConfigured: Boolean(supabaseUrl && serviceKey),
    supabaseUpserted,
    supabaseErrors,
    counts: {
      dailySales: sales.length,
      signals: signals.length,
      healthLogs: healthLogs.length,
    },
    healthLogs,
    uiSales,
    uiSignals,
    uiHealth,
    uiCounties,
    deltaPreview: {
      sales: sales.slice(0, 5),
      signals: signals.slice(0, 5),
    },
  });

  if (opsUpdate.setCookieHeader) {
    res.cookies.set(opsUpdate.setCookieHeader.name, opsUpdate.setCookieHeader.value, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }

  return res;
}
