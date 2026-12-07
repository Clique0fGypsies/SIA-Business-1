import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { SavedDealWorkspace } from "./screener-types.ts";

async function getCookieStore() {
  const mod = await import("next/headers.js").catch(() => import("next/headers"));
  return await mod.cookies();
}

export type EmbargoHours = 0 | 24 | 48;
export type RefundDecision = "PENDING" | "APPROVED" | "HELD" | "DENIED";

export type OpsStatePayload = {
  embargoHours: EmbargoHours;
  refundDecisions: Record<string, { decision: RefundDecision; note?: string; stripeRefundId?: string; updatedAt: string }>;
  monthlyChecklist: Record<string, boolean>;
  lastManualSyncAt: string | null;
  updatedAt: string;
  persistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
};

export type FieldNoteEntry = {
  targetKey: string;
  address: string;
  note: string;
  updatedAt: string;
};

export type StripeEntitlement = {
  planKey: string;
  status: string;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  quickScreenCredits: number;
  deepDiveCredits: number;
  updatedAt: string;
};

const OPS_COOKIE_NAME = "sia_ops_state_v1";
const NOTES_COOKIE_NAME = "sia_notes_state_v1";
const ENTITLEMENT_COOKIE_NAME = "sia_entitlement_v1";
const SESSION_ID_COOKIE = "sia_ws_sid_v1";

type GlobalWorkspaceMemory = {
  dealsBySession: Map<string, Map<string, SavedDealWorkspace>>;
  opsFallback?: OpsStatePayload;
};

const globalMem = globalThis as typeof globalThis & { __siaWorkspaceMem?: GlobalWorkspaceMemory };
if (!globalMem.__siaWorkspaceMem) {
  globalMem.__siaWorkspaceMem = {
    dealsBySession: new Map(),
  };
}

function getHmacSecret(): string {
  return (
    process.env.CRON_SECRET ||
    process.env.STRIPE_WEBHOOK_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "sia-phase4-local-hmac-key"
  );
}

export function signPayload(rawJson: string): string {
  const b64 = Buffer.from(rawJson, "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getHmacSecret()).update(b64, "utf8").digest("base64url");
  return `${b64}.${sig}`;
}

export function verifySignedPayload<T>(token: string | undefined): T | null {
  if (!token || !token.includes(".")) return null;
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) return null;
  const expected = crypto.createHmac("sha256", getHmacSecret()).update(b64, "utf8").digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function defaultOpsState(): OpsStatePayload {
  return {
    embargoHours: 24,
    refundDecisions: {},
    monthlyChecklist: {},
    lastManualSyncAt: null,
    updatedAt: new Date().toISOString(),
    persistenceMode: getSupabaseAdmin() ? "SUPABASE_LIVE" : "SESSION_PERSISTED",
  };
}

export async function readOpsState(): Promise<OpsStatePayload> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("sia_ops_state")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        const hours = Number(data.embargo_hours);
        return {
          embargoHours: hours === 0 || hours === 48 ? hours : 24,
          refundDecisions: (data.refund_decisions as OpsStatePayload["refundDecisions"]) ?? {},
          monthlyChecklist: (data.monthly_checklist_state as Record<string, boolean>) ?? {},
          lastManualSyncAt: (data.last_manual_sync_at as string | null) ?? null,
          updatedAt: (data.updated_at as string) || new Date().toISOString(),
          persistenceMode: "SUPABASE_LIVE",
        };
      }
    } catch {
      // Fall through cleanly to signed cookie store.
    }
  }

  try {
    const store = await getCookieStore();
    const raw = store.get(OPS_COOKIE_NAME)?.value;
    const parsed = verifySignedPayload<OpsStatePayload>(raw);
    if (parsed) {
      return { ...parsed, persistenceMode: "SESSION_PERSISTED" };
    }
  } catch {
    // Request context may be unavailable during unit tests.
  }

  return globalMem.__siaWorkspaceMem?.opsFallback ?? defaultOpsState();
}

export async function writeOpsState(
  patch: Partial<Omit<OpsStatePayload, "persistenceMode" | "updatedAt">>,
): Promise<{ state: OpsStatePayload; setCookieHeader?: { name: string; value: string } }> {
  const current = await readOpsState();
  const next: OpsStatePayload = {
    embargoHours:
      patch.embargoHours === 0 || patch.embargoHours === 24 || patch.embargoHours === 48
        ? patch.embargoHours
        : current.embargoHours,
    refundDecisions: patch.refundDecisions ? { ...current.refundDecisions, ...patch.refundDecisions } : current.refundDecisions,
    monthlyChecklist: patch.monthlyChecklist ? { ...current.monthlyChecklist, ...patch.monthlyChecklist } : current.monthlyChecklist,
    lastManualSyncAt: patch.lastManualSyncAt !== undefined ? patch.lastManualSyncAt : current.lastManualSyncAt,
    updatedAt: new Date().toISOString(),
    persistenceMode: getSupabaseAdmin() ? "SUPABASE_LIVE" : "SESSION_PERSISTED",
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data: existing } = await supabase.from("sia_ops_state").select("id").limit(1).maybeSingle();
      const row = {
        embargo_hours: next.embargoHours,
        refund_decisions: next.refundDecisions,
        monthly_checklist_state: next.monthlyChecklist,
        last_manual_sync_at: next.lastManualSyncAt,
        updated_at: next.updatedAt,
      };
      if (existing?.id) {
        await supabase.from("sia_ops_state").update(row).eq("id", existing.id);
      } else {
        await supabase.from("sia_ops_state").insert(row);
      }
    } catch {
      // Still return signed cookie fallback so ops action persists.
    }
  }

  if (globalMem.__siaWorkspaceMem) {
    globalMem.__siaWorkspaceMem.opsFallback = next;
  }

  return {
    state: next,
    setCookieHeader: { name: OPS_COOKIE_NAME, value: signPayload(JSON.stringify(next)) },
  };
}

export async function readFieldNotes(): Promise<{
  notes: Record<string, FieldNoteEntry>;
  persistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
}> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("sia_field_notes")
        .select("target_key, address, note, updated_at")
        .order("updated_at", { ascending: false })
        .limit(200);
      if (!error && Array.isArray(data)) {
        const out: Record<string, FieldNoteEntry> = {};
        for (const r of data) {
          out[String(r.target_key)] = {
            targetKey: String(r.target_key),
            address: String(r.address ?? ""),
            note: String(r.note ?? ""),
            updatedAt: String(r.updated_at ?? new Date().toISOString()),
          };
        }
        return { notes: out, persistenceMode: "SUPABASE_LIVE" };
      }
    } catch {
      // Fall through to signed cookie.
    }
  }

  try {
    const store = await getCookieStore();
    const parsed = verifySignedPayload<Record<string, FieldNoteEntry>>(store.get(NOTES_COOKIE_NAME)?.value);
    if (parsed) return { notes: parsed, persistenceMode: "SESSION_PERSISTED" };
  } catch {
    // Ignore outside request context.
  }

  return { notes: {}, persistenceMode: "SESSION_PERSISTED" };
}

export async function writeFieldNote(entry: { targetKey: string; address: string; note: string }): Promise<{
  notes: Record<string, FieldNoteEntry>;
  cookieValue: string;
  cookieName: string;
  persistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
}> {
  const existing = await readFieldNotes();
  const updated: Record<string, FieldNoteEntry> = { ...existing.notes };
  const cleanNote = entry.note.trim();
  const nowIso = new Date().toISOString();

  if (cleanNote) {
    updated[entry.targetKey] = {
      targetKey: entry.targetKey,
      address: entry.address,
      note: cleanNote,
      updatedAt: nowIso,
    };
  } else {
    delete updated[entry.targetKey];
  }

  const supabase = getSupabaseAdmin();
  let mode: "SUPABASE_LIVE" | "SESSION_PERSISTED" = "SESSION_PERSISTED";
  if (supabase) {
    try {
      if (cleanNote) {
        const { data: existingNote } = await supabase
          .from("sia_field_notes")
          .select("id")
          .eq("target_key", entry.targetKey)
          .limit(1)
          .maybeSingle();
        if (existingNote?.id) {
          await supabase
            .from("sia_field_notes")
            .update({ address: entry.address, note: cleanNote, updated_at: nowIso })
            .eq("id", existingNote.id);
        } else {
          await supabase.from("sia_field_notes").insert({
            target_key: entry.targetKey,
            address: entry.address,
            note: cleanNote,
            updated_at: nowIso,
          });
        }
      } else {
        await supabase.from("sia_field_notes").delete().eq("target_key", entry.targetKey);
      }
      mode = "SUPABASE_LIVE";
    } catch {
      // Fall through to signed cookie persistence.
    }
  }

  return {
    notes: updated,
    cookieName: NOTES_COOKIE_NAME,
    cookieValue: signPayload(JSON.stringify(updated)),
    persistenceMode: mode,
  };
}

async function resolveSessionId(): Promise<{ sessionId: string; isNew: boolean }> {
  try {
    const store = await getCookieStore();
    const verified = verifySignedPayload<{ sid: string }>(store.get(SESSION_ID_COOKIE)?.value);
    if (verified?.sid) return { sessionId: verified.sid, isNew: false };
  } catch {
    // Ignore outside request context.
  }
  return { sessionId: crypto.randomUUID(), isNew: true };
}

export async function listSavedDeals(): Promise<{
  deals: SavedDealWorkspace[];
  persistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
}> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("sia_deal_workspaces")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(50);
      if (!error && Array.isArray(data)) {
        const deals: SavedDealWorkspace[] = data
          .map((row) => ({
            id: String(row.id),
            title: String(row.title),
            address: String(row.address ?? ""),
            assetClass: String(row.asset_class ?? "Commercial"),
            units: Number(row.units ?? 1),
            askingPrice: Number(row.asking_price ?? 0),
            offerPrice: Number(row.offer_price ?? 0),
            screenerDeal: row.screener_payload as SavedDealWorkspace["screenerDeal"],
            omPackage: (row.om_payload as SavedDealWorkspace["omPackage"]) ?? undefined,
            fieldNotes: (row.field_notes as string | null) ?? undefined,
            sourceSignalId: (row.source_signal_id as string | null) ?? undefined,
            updatedAt: String(row.updated_at ?? new Date().toISOString()),
          }))
          .filter((d) => Boolean(d.screenerDeal));
        return { deals, persistenceMode: "SUPABASE_LIVE" };
      }
    } catch {
      // Fall through cleanly.
    }
  }

  const { sessionId } = await resolveSessionId();
  const map = globalMem.__siaWorkspaceMem?.dealsBySession.get(sessionId);
  const deals = map ? Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [];
  return { deals, persistenceMode: "SESSION_PERSISTED" };
}

export async function saveDealWorkspace(deal: SavedDealWorkspace): Promise<{
  saved: SavedDealWorkspace;
  persistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
  sessionCookie?: { name: string; value: string };
}> {
  const { sessionId, isNew } = await resolveSessionId();
  const normalized: SavedDealWorkspace = {
    ...deal,
    id: deal.id || `deal-${crypto.randomUUID().slice(0, 8)}`,
    updatedAt: new Date().toISOString(),
  };

  const supabase = getSupabaseAdmin();
  let mode: "SUPABASE_LIVE" | "SESSION_PERSISTED" = "SESSION_PERSISTED";
  if (supabase) {
    try {
      const { error } = await supabase.from("sia_deal_workspaces").upsert(
        {
          id: /^[0-9a-f-]{36}$/i.test(normalized.id) ? normalized.id : undefined,
          title: normalized.title,
          address: normalized.address,
          asset_class: normalized.assetClass,
          units: normalized.units,
          asking_price: normalized.askingPrice,
          offer_price: normalized.offerPrice,
          screener_payload: normalized.screenerDeal,
          om_payload: normalized.omPackage ?? null,
          field_notes: normalized.fieldNotes ?? null,
          source_signal_id: normalized.sourceSignalId ?? null,
          updated_at: normalized.updatedAt,
        },
        { onConflict: "id" },
      );
      if (!error) mode = "SUPABASE_LIVE";
    } catch {
      // Fallback to session store.
    }
  }

  if (globalMem.__siaWorkspaceMem) {
    let map = globalMem.__siaWorkspaceMem.dealsBySession.get(sessionId);
    if (!map) {
      map = new Map();
      globalMem.__siaWorkspaceMem.dealsBySession.set(sessionId, map);
    }
    map.set(normalized.id, normalized);
  }

  return {
    saved: normalized,
    persistenceMode: mode,
    sessionCookie: isNew ? { name: SESSION_ID_COOKIE, value: signPayload(JSON.stringify({ sid: sessionId })) } : undefined,
  };
}

export async function deleteDealWorkspace(id: string): Promise<{ deleted: boolean }> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      await supabase.from("sia_deal_workspaces").delete().eq("id", id);
    } catch {
      // Ignore and remove from session store.
    }
  }
  const { sessionId } = await resolveSessionId();
  const map = globalMem.__siaWorkspaceMem?.dealsBySession.get(sessionId);
  const deleted = map ? map.delete(id) : false;
  return { deleted };
}

export async function readEntitlement(): Promise<StripeEntitlement | null> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("sia_stripe_entitlements")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!error && data) {
        return {
          planKey: String(data.plan_key),
          status: String(data.status),
          stripeCustomerId: (data.stripe_customer_id as string | null) ?? null,
          stripeSubscriptionId: (data.stripe_subscription_id as string | null) ?? null,
          quickScreenCredits: Number(data.quick_screen_credits ?? 0),
          deepDiveCredits: Number(data.deep_dive_credits ?? 0),
          updatedAt: String(data.updated_at ?? new Date().toISOString()),
        };
      }
    } catch {
      // Fall through to signed cookie.
    }
  }

  try {
    const store = await getCookieStore();
    return verifySignedPayload<StripeEntitlement>(store.get(ENTITLEMENT_COOKIE_NAME)?.value);
  } catch {
    return null;
  }
}

export function buildEntitlementCookie(ent: StripeEntitlement) {
  return { name: ENTITLEMENT_COOKIE_NAME, value: signPayload(JSON.stringify(ent)) };
}
