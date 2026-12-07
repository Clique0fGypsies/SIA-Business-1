"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { StripeEntitlement } from "@/lib/workspace-store";

type PlanKey = "operator_bundle" | "signal_pro" | "quick_screen" | "deep_dive";

const PLAN_LABELS: Record<string, string> = {
  operator_bundle: "SIA Operator Bundle ($299/mo)",
  signal_pro: "SIA Signal Pro ($149/mo)",
  quick_screen: "SIA Quick Screen ($69 one-time)",
  deep_dive: "SIA Full Deep Dive ($199 one-time)",
};

const PRICING_TIERS: Array<{
  key: PlanKey;
  badge: string;
  name: string;
  price: string;
  cadence: string;
  description: string;
  features: string[];
  recommended?: boolean;
}> = [
  {
    key: "operator_bundle",
    badge: "MOST COMPLETE",
    name: "SIA Operator Bundle",
    price: "$299",
    cadence: "per month",
    description: "Full access to SIA Signal 24h feeds + Forensic Screener underwriting pipeline + OM Studio.",
    features: [
      "24h Daily Recorded Sales + Stacked Distress & CMBS Maturity alerts",
      "Drive-By / Tour Mode (GPS filter, 1-tap Street View, persisted field notes)",
      "Owner Outreach Pack (.docx letter + script) & 1-click CSV export",
      "Unlimited Quick Screens + 3 Full Deep Dives / mo + OM Studio exports",
    ],
    recommended: true,
  },
  {
    key: "signal_pro",
    badge: "SOURCING",
    name: "Signal Pro",
    price: "$149",
    cadence: "per month",
    description: "Select Intelligence Analytics (SIA) — Signal for active brokers and acquisitions teams.",
    features: [
      "24h semi-live county commercial sale transfers with lag transparency",
      "Stacked permit, tax delinquency, reassessment & SEC ABS-EE alerts",
      "1-click Owner Outreach Pack (.docx direct mail + cold-call script)",
      "1-click CSV export & Screener deal handoff",
    ],
  },
  {
    key: "quick_screen",
    badge: "PAY-PER-SCREEN",
    name: "Quick Screen",
    price: "$69",
    cadence: "one-time per deal",
    description: "Rapid F21 Forensic Scorecard & red-flag triage before you spend a week on an OM.",
    features: [
      "Multi-format VDR upload (.pdf, .xlsx, .csv, .txt) + live Census/FEMA/UST enrichment",
      "Verified Actuals vs. SIA Run-Rate vs. Broker Pro Forma bridge",
      "4-slider What-If sandbox + 3-band Price Guidance",
      "5-Min Kill-Switch phone questions & citation-anchored broker reply",
    ],
  },
  {
    key: "deep_dive",
    badge: "PAY-PER-SCREEN",
    name: "Full Deep Dive",
    price: "$199",
    cadence: "one-time per deal",
    description: "Institutional PAIO F01–F36-B package ready for IC review and lender conversations.",
    features: [
      "Everything in Quick Screen plus full rent-roll & lease audit",
      "7-Tab live-formula .xlsx workbook + OM Studio .docx/.xlsx/PDF export",
      "Primary-source FEMA, Census, Treasury & SOFR context",
      "60-second audio brief + auto-refund guarantee if input fails validation",
    ],
  },
];

export default function LandingClient({ entitlement }: { entitlement: StripeEntitlement | null }) {
  const searchParams = useSearchParams();
  const checkoutState = searchParams.get("checkout");
  const checkoutPlan = searchParams.get("plan") || "";

  const [checkoutEmail, setCheckoutEmail] = useState("");
  const [checkoutNotice, setCheckoutNotice] = useState<{ tone: "info" | "warn"; text: string } | null>(null);
  const [busyPlan, setBusyPlan] = useState<PlanKey | "portal" | null>(null);

  const [authEmail, setAuthEmail] = useState("");
  const [authNotice, setAuthNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const handleCheckout = async (plan: PlanKey) => {
    setBusyPlan(plan);
    setCheckoutNotice(null);
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, email: checkoutEmail.trim() || undefined }),
      });
      const data = (await res.json()) as { url?: string; message?: string; error?: string };
      if (res.ok && data.url) {
        window.location.assign(data.url);
        return;
      }
      setCheckoutNotice({
        tone: "warn",
        text: data.message || data.error || "Unable to start Stripe Checkout session.",
      });
    } catch {
      setCheckoutNotice({ tone: "warn", text: "Network error contacting /api/stripe/checkout." });
    } finally {
      setBusyPlan(null);
    }
  };

  const handleBillingPortal = async () => {
    setBusyPlan("portal");
    setCheckoutNotice(null);
    try {
      const res = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { url?: string; message?: string; error?: string };
      if (res.ok && data.url) {
        window.location.assign(data.url);
        return;
      }
      setCheckoutNotice({
        tone: "warn",
        text: data.message || data.error || "Unable to open Stripe Billing Portal.",
      });
    } catch {
      setCheckoutNotice({ tone: "warn", text: "Network error contacting /api/stripe/portal." });
    } finally {
      setBusyPlan(null);
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: authEmail }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (res.ok) {
        setAuthNotice({ tone: "ok", text: data.message || "Magic link sent." });
      } else {
        setAuthNotice({ tone: "warn", text: data.message || data.error || "Unable to send magic link." });
      }
    } catch {
      setAuthNotice({ tone: "warn", text: "Network error contacting /api/auth/magic-link." });
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="stack-lg">
      {checkoutState === "success" ? (
        <div className="banner banner-info row-between" role="status">
          <span>
            <strong>&#10004; Checkout Complete:</strong> Active entitlement recorded for{" "}
            <strong>{PLAN_LABELS[checkoutPlan] || checkoutPlan || "your SIA plan"}</strong>. Launch Signal, Forensic
            Screener, or OM Studio below.
          </span>
          <button type="button" className="btn btn-sm" disabled={busyPlan === "portal"} onClick={handleBillingPortal}>
            {busyPlan === "portal" ? "Opening Portal..." : "Manage Billing (Stripe Portal)"}
          </button>
        </div>
      ) : checkoutState === "cancelled" ? (
        <div className="banner" role="status">
          Checkout cancelled for {PLAN_LABELS[checkoutPlan] || checkoutPlan || "selected plan"}. No charge was made.
        </div>
      ) : null}

      {entitlement ? (
        <div className="card-alt row-between" role="status">
          <div>
            <strong>Active Plan Entitlement:</strong> {PLAN_LABELS[entitlement.planKey] || entitlement.planKey} (
            {entitlement.status}) · Credits: {entitlement.quickScreenCredits} Quick / {entitlement.deepDiveCredits} Deep
            Dive
          </div>
          <button type="button" className="btn btn-sm" disabled={busyPlan === "portal"} onClick={handleBillingPortal}>
            {busyPlan === "portal" ? "Opening Portal..." : "Manage Billing (Stripe Portal)"}
          </button>
        </div>
      ) : null}

      {/* Hero */}
      <section className="card stack-md" aria-labelledby="hero-heading">
        <div className="row-wrap">
          <span className="pill pill-info">PAIO MULTI-FRAMEWORK SYNTHESIS · F01–F36-B</span>
          <span className="pill pill-ok">&#10004; LIVE COUNTY/SEC &amp; CORPUS SYNC</span>
        </div>
        <h1 id="hero-heading">Select Intelligence Analytics (SIA)</h1>
        <p className="muted" style={{ fontSize: "1.05rem", maxWidth: "74ch", margin: 0 }}>
          Institutional commercial real estate sourcing, forensic deal underwriting, and Offering Memorandum studio in
          one disciplined workspace. Track 24-hour county sale transfers and distress signals, audit any VDR package
          against verified public records, and publish lender/LP-ready OMs.
        </p>
        <div className="row-wrap">
          <Link href="/signal" className="btn btn-primary">
            Open SIA Signal &rarr;
          </Link>
          <Link href="/screener" className="btn">
            Open Forensic Screener &rarr;
          </Link>
          <Link href="/om-generator" className="btn">
            Open OM Studio &rarr;
          </Link>
          <Link href="/admin" className="btn">
            Principal Command Center
          </Link>
        </div>
      </section>

      {/* Core Products */}
      <section aria-labelledby="products-heading" className="stack-md">
        <h2 id="products-heading">Core Products</h2>
        <div className="grid-3">
          <article className="card stack-md">
            <div className="row-between">
              <span className="pill pill-ok">&#9670; PRODUCT 1</span>
              <span className="mono muted" style={{ fontSize: "0.82rem" }}>
                /signal
              </span>
            </div>
            <h3>Select Intelligence Analytics (SIA) — Signal</h3>
            <p className="muted" style={{ margin: 0 }}>
              <em>24-Hour CRE Sale Records, Distress, Permit &amp; Debt-Maturity Intelligence</em>
            </p>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              <li>Live 24h county &amp; SEC ABS-EE sync with Principal First-Look embargo enforcement</li>
              <li>Drive-By / Tour Mode with GPS distance filter, Street View, and persisted field notes</li>
              <li>1-click Owner Outreach Pack (.docx letter + script), CSV export &amp; Screener handoff</li>
            </ul>
            <div>
              <Link href="/signal" className="btn btn-primary">
                Launch SIA Signal &rarr;
              </Link>
            </div>
          </article>

          <article className="card stack-md">
            <div className="row-between">
              <span className="pill pill-info">&#9632; PRODUCT 2</span>
              <span className="mono muted" style={{ fontSize: "0.82rem" }}>
                /screener
              </span>
            </div>
            <h3>Select Intelligence Analytics (SIA) — Forensic Screener</h3>
            <p className="muted" style={{ margin: 0 }}>
              <em>Automated OM, Rent-Roll &amp; PAIO F01–F36-B Deal Underwriting</em>
            </p>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              <li>Multi-format VDR upload (.pdf, .xlsx, .csv, .txt) + manual entry + Census/FEMA/UST enrichment</li>
              <li>Dynamic F21 Scorecard, 4-slider What-If sandbox &amp; 3-band Price Guidance</li>
              <li>7-Tab live-formula .xlsx export, Saved Deals pipeline &amp; 1-click OM Studio bridge</li>
            </ul>
            <div>
              <Link href="/screener" className="btn btn-primary">
                Launch Forensic Screener &rarr;
              </Link>
            </div>
          </article>

          <article className="card stack-md">
            <div className="row-between">
              <span className="pill pill-info">&#9672; STUDIO</span>
              <span className="mono muted" style={{ fontSize: "0.82rem" }}>
                /om-generator
              </span>
            </div>
            <h3>Select Intelligence Analytics (SIA) — OM Studio</h3>
            <p className="muted" style={{ margin: 0 }}>
              <em>Institutional Offering Memorandum Generator</em>
            </p>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              <li>3 Audience Modes: LP / Co-GP Capital-Raise, Sell-Side Listing &amp; Lender Debt Package</li>
              <li>F21 Pre-Publication Privacy Gates (Tenant PII Redaction, Yr 10 Payoff Fix, Blind Teaser)</li>
              <li>Exports Print-PDF, editable Word (.docx), live-formula (.xlsx) &amp; email teasers</li>
            </ul>
            <div>
              <Link href="/om-generator" className="btn btn-primary">
                Launch OM Studio &rarr;
              </Link>
            </div>
          </article>
        </div>
      </section>

      {/* Self-Serve Pricing */}
      <section aria-labelledby="pricing-heading" className="stack-md">
        <div className="row-between">
          <div className="stack-sm">
            <h2 id="pricing-heading">Self-Serve Pricing</h2>
            <p className="muted" style={{ margin: 0 }}>
              Stripe Checkout &amp; Billing Portal routes (<span className="mono">/api/stripe/checkout</span>,{" "}
              <span className="mono">/api/stripe/portal</span>, <span className="mono">/api/stripe/webhook</span>).
            </p>
          </div>
          <div className="row-wrap" style={{ alignItems: "flex-end" }}>
            <div style={{ minWidth: 240 }}>
              <label htmlFor="checkout-email" className="kpi-label" style={{ display: "block", marginBottom: 4 }}>
                Optional receipt email for Checkout
              </label>
              <input
                id="checkout-email"
                type="email"
                className="input"
                placeholder="you@firm.com"
                value={checkoutEmail}
                onChange={(e) => setCheckoutEmail(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn"
              disabled={busyPlan === "portal"}
              onClick={handleBillingPortal}
            >
              {busyPlan === "portal" ? "Opening Portal..." : "Manage Billing (Stripe Portal)"}
            </button>
          </div>
        </div>

        {checkoutNotice ? (
          <div
            role="status"
            aria-live="polite"
            className={checkoutNotice.tone === "warn" ? "banner" : "banner banner-info"}
          >
            {checkoutNotice.text}
          </div>
        ) : null}

        <div className="grid-4">
          {PRICING_TIERS.map((tier) => (
            <article
              key={tier.key}
              className="card stack-md"
              style={tier.recommended ? { borderWidth: 2, borderColor: "var(--accent)" } : undefined}
            >
              <div className="row-between">
                <span className={tier.recommended ? "pill pill-info" : "pill"}>{tier.badge}</span>
              </div>
              <div className="stack-sm">
                <h3>{tier.name}</h3>
                <div>
                  <span className="kpi-value">{tier.price}</span>{" "}
                  <span className="muted" style={{ fontSize: "0.88rem" }}>
                    {tier.cadence}
                  </span>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
                  {tier.description}
                </p>
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.88rem", flexGrow: 1 }}>
                {tier.features.map((feat) => (
                  <li key={feat} style={{ marginBottom: 4 }}>
                    {feat}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={tier.recommended ? "btn btn-primary" : "btn"}
                disabled={busyPlan !== null}
                onClick={() => handleCheckout(tier.key)}
                style={{ width: "100%" }}
              >
                {busyPlan === tier.key ? "Connecting to Stripe..." : `Select ${tier.name}`}
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* Supabase Magic-Link Auth Shell */}
      <section className="card stack-md" aria-labelledby="auth-heading">
        <div className="row-between">
          <div className="stack-sm">
            <h2 id="auth-heading">Sign In with Supabase Magic Link</h2>
            <p className="muted" style={{ margin: 0 }}>
              Passwordless email sign-in via <span className="mono">/api/auth/magic-link</span>. No passwords to manage.
            </p>
          </div>
          <span className="pill">TENANT RLS READY</span>
        </div>

        <form onSubmit={handleMagicLink} className="row-wrap" noValidate>
          <div style={{ flex: "1 1 280px" }}>
            <label htmlFor="magic-email" className="sr-only">
              Work email address for magic sign-in link
            </label>
            <input
              id="magic-email"
              type="email"
              required
              className="input"
              placeholder="name@company.com"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={authBusy}>
            {authBusy ? "Sending..." : "Send Magic Link"}
          </button>
        </form>

        {authNotice ? (
          <div
            role="status"
            aria-live="polite"
            className={authNotice.tone === "ok" ? "banner banner-info" : "banner"}
          >
            {authNotice.text}
          </div>
        ) : null}
      </section>
    </div>
  );
}
