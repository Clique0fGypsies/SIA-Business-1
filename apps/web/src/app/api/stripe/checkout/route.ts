import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

type PlanKey = "operator_bundle" | "signal_pro" | "quick_screen" | "deep_dive";

const PLAN_CONFIG: Record<PlanKey, { envKey: string; mode: "subscription" | "payment"; label: string; displayPrice: string }> = {
  operator_bundle: {
    envKey: "STRIPE_PRICE_OPERATOR_BUNDLE",
    mode: "subscription",
    label: "SIA Operator Bundle",
    displayPrice: "$299/mo",
  },
  signal_pro: {
    envKey: "STRIPE_PRICE_SIGNAL_PRO",
    mode: "subscription",
    label: "SIA Signal Pro",
    displayPrice: "$149/mo",
  },
  quick_screen: {
    envKey: "STRIPE_PRICE_QUICK_SCREEN",
    mode: "payment",
    label: "SIA Quick Screen",
    displayPrice: "$69 one-time",
  },
  deep_dive: {
    envKey: "STRIPE_PRICE_DEEP_DIVE",
    mode: "payment",
    label: "SIA Full Deep Dive",
    displayPrice: "$199 one-time",
  },
};

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { plan?: string; email?: string };
  const planKey = body.plan as PlanKey | undefined;
  if (!planKey || !(planKey in PLAN_CONFIG)) {
    return NextResponse.json({ error: "Invalid plan selected." }, { status: 400 });
  }

  const plan = PLAN_CONFIG[planKey];
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const priceId = process.env[plan.envKey];
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

  if (!secretKey || !priceId) {
    return NextResponse.json(
      {
        configured: false,
        plan: plan.label,
        displayPrice: plan.displayPrice,
        message: `Stripe Checkout is not configured in this environment yet. Set STRIPE_SECRET_KEY and ${plan.envKey} in .env.local to enable live checkout.`,
      },
      { status: 503 },
    );
  }

  const form = new URLSearchParams();
  form.set("mode", plan.mode);
  form.set("line_items[0][price]", priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", `${siteUrl}/?checkout=success&plan=${planKey}`);
  form.set("cancel_url", `${siteUrl}/?checkout=cancelled&plan=${planKey}`);
  if (body.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    form.set("customer_email", body.email);
  }

  const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const data = (await stripeRes.json()) as { url?: string; error?: { message?: string } };
  if (!stripeRes.ok || !data.url) {
    return NextResponse.json(
      { error: data.error?.message || "Stripe Checkout session creation failed." },
      { status: 502 },
    );
  }

  return NextResponse.json({ configured: true, url: data.url });
}
