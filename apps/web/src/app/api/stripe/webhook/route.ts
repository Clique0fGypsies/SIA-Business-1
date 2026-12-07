import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/workspace-store";

export const runtime = "nodejs";

function verifyStripeSignature(payload: string, sigHeader: string, secret: string): boolean {
  const parts = sigHeader.split(",").reduce<Record<string, string[]>>((acc, part) => {
    const [k, v] = part.split("=");
    if (k && v) {
      acc[k.trim()] = acc[k.trim()] || [];
      acc[k.trim()].push(v.trim());
    }
    return acc;
  }, {});

  const timestamp = parts.t?.[0];
  const signatures = parts.v1 ?? [];
  if (!timestamp || signatures.length === 0) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "hex");
  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, "hex");
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { received: false, error: "STRIPE_WEBHOOK_SECRET is not configured on the server." },
      { status: 503 },
    );
  }

  const sigHeader = req.headers.get("stripe-signature");
  if (!sigHeader) {
    return NextResponse.json({ error: "Missing stripe-signature header." }, { status: 400 });
  }

  const rawBody = await req.text();
  if (!verifyStripeSignature(rawBody, sigHeader, webhookSecret)) {
    return NextResponse.json({ error: "Invalid Stripe webhook signature." }, { status: 400 });
  }

  const event = JSON.parse(rawBody) as {
    id?: string;
    type?: string;
    data?: {
      object?: {
        customer?: string;
        subscription?: string;
        status?: string;
        metadata?: { plan_key?: string; org_id?: string };
      };
    };
  };

  const obj = event.data?.object;
  const supabase = getSupabaseAdmin();
  let entitlementUpserted = false;

  if (supabase && obj?.customer) {
    const planKey = obj.metadata?.plan_key || "operator_bundle";
    const isQuick = planKey === "quick_screen";
    const isDeep = planKey === "deep_dive";
    try {
      const { error } = await supabase.from("sia_stripe_entitlements").upsert(
        {
          org_id: obj.metadata?.org_id || null,
          stripe_customer_id: obj.customer,
          stripe_subscription_id: obj.subscription || null,
          plan_key: planKey,
          status: obj.status || (event.type === "customer.subscription.deleted" ? "canceled" : "active"),
          quick_screen_credits: isQuick ? 1 : planKey === "operator_bundle" ? 999 : 0,
          deep_dive_credits: isDeep ? 1 : planKey === "operator_bundle" ? 3 : 0,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "stripe_customer_id" },
      );
      entitlementUpserted = !error;
    } catch {
      entitlementUpserted = false;
    }
  }

  return NextResponse.json({
    received: true,
    eventId: event.id ?? null,
    eventType: event.type ?? "unknown",
    entitlementUpserted,
  });
}
