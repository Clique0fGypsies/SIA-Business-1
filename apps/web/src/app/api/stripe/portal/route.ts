import { NextRequest, NextResponse } from "next/server";
import { readEntitlement } from "@/lib/workspace-store";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { customerId?: string };
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

  if (!stripeKey) {
    return NextResponse.json(
      {
        configured: false,
        message:
          "Stripe Billing Portal is not configured yet. Set STRIPE_SECRET_KEY in Vercel / .env.local to manage active subscriptions.",
      },
      { status: 503 },
    );
  }

  const entitlement = await readEntitlement();
  const customerId = body.customerId || entitlement?.stripeCustomerId;
  if (!customerId) {
    return NextResponse.json(
      {
        configured: true,
        message:
          "No Stripe customer ID is linked to this session yet. Complete a Stripe Checkout session first to open the Billing Portal.",
      },
      { status: 400 },
    );
  }

  const form = new URLSearchParams({
    customer: customerId,
    return_url: `${siteUrl}/`,
  });

  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const data = (await res.json()) as { url?: string; error?: { message?: string } };
  if (!res.ok || !data.url) {
    return NextResponse.json(
      { error: data.error?.message || "Failed to create Stripe Billing Portal session." },
      { status: 502 },
    );
  }

  return NextResponse.json({ configured: true, url: data.url });
}
