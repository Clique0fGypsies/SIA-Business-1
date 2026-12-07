"use client";

import React, { useState } from "react";
import Link from "next/link";

type PlanKey = "operator_bundle" | "signal_pro" | "quick_screen" | "deep_dive";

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
    description: "Full access to SIA Signal 24h feeds + Forensic Screener underwriting pipeline.",
    features: [
      "24h Daily Recorded Sales + Stacked Distress & CMBS Maturity alerts",
      "Drive-By / Tour Mode (GPS filter, 1-tap Street View, field notes)",
      "Owner Outreach Pack generator & 1-click CSV export",
      "Unlimited Quick Screens + 3 Full Deep Dives / mo included",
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
      "1-click Owner Outreach Pack (direct mail + cold-call script)",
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
      "Drag-and-drop messy VDR or screen@ Email-to-Underwrite",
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
      "7-Tab live-formula .xlsx workbook export",
      "Primary-source FEMA, Census, Treasury & SOFR context",
      "60-second audio brief + auto-refund guarantee if input fails validation",
    ],
  },
];

export default function LandingClient() {
  const [checkoutEmail, setCheckoutEmail] = useState("");
  const [checkoutNotice, setCheckoutNotice] = useState<{ tone: "info" | "warn"; text: string } | null>(null);
  const [busyPlan, setBusyPlan] = useState<PlanKey | null>(null);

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
      {/* Hero */}
      <section className="card stack-md" aria-labelledby="hero-heading">
        <div className="row-wrap">
          <span className="pill pill-info">PAIO MULTI-FRAMEWORK SYNTHESIS · F01–F36-B</span>
          <span className="pill pill-ok">&#10004; LIVE COUNTY/SEC &amp; CORPUS SYNC</span>
        </div>
        <h1 id="hero-heading">Select Intelligence Analytics (SIA)</h1>
        <p className="muted" style={{ fontSize: "1.05rem", maxWidth: "74ch", margin: 0 }}>
          Institutional commercial real estate sourcing and forensic deal underwriting in one disciplined workspace.
          Track 24-hour county commercial sale transfers and stacked distress signals, then audit any offering
          memorandum against verified trailing actuals in minutes.
        </p>
        <div className="row-wrap">
          <Link href="/signal" className="btn btn-primary">
            Open SIA Signal &rarr;
          </Link>
          <Link href="/screener" className="btn">
            Open Forensic Screener &rarr;
          </Link>
          <Link href="/admin" className="btn">
            Principal Command Center
          </Link>
        </div>
      </section>

      {/* Two Core Products */}
      <section aria-labelledby="products-heading" className="stack-md">
        <h2 id="products-heading">Core Products</h2>
        <div className="grid-2">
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
              <li>24h daily commercial recorded sales with explicit county poll freshness &amp; recording-lag badges</li>
              <li>Stacked distress &amp; SEC EDGAR ABS-EE CMBS loan maturity watchlists</li>
              <li>Drive-By / Tour Mode with GPS distance filter, 1-tap Street View/Directions, and field notes</li>
              <li>1-click Owner Outreach Pack, CSV export, and pre-filled handoff to Forensic Screener</li>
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
              <li>Messy-VDR drag-and-drop dropzone plus dedicated <span className="mono">screen@</span> email-to-underwrite</li>
              <li>F21 Forensic Scorecard (0–100) separating Verified Actuals vs. SIA Run-Rate vs. Broker Pro Forma</li>
              <li>4 thumb-friendly What-If sliders recalculating DSCR, CoC, Debt Yield &amp; 3-band Price Guidance</li>
              <li>7-Tab live-formula .xlsx export, citation-anchored broker reply, kill-switch questions &amp; 60s TTS brief</li>
            </ul>
            <div>
              <Link href="/screener" className="btn btn-primary">
                Launch Forensic Screener &rarr;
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
              Stripe Checkout routes are env-driven (<span className="mono">/api/stripe/checkout</span> &amp;{" "}
              <span className="mono">/api/stripe/webhook</span>). No payment credentials are committed to source.
            </p>
          </div>
          <div style={{ minWidth: 260 }}>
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
