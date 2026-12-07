"use client";

import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import bueDealRaw from "@/data/bue_llc_deal.json";
import { buildGatedOmView, parseSiaCsvText, parseSiaWorkbookBuffer } from "@/lib/om-parser";
import { omPackageToScreenerDeal } from "@/lib/screener-engine";
import type { OmAudienceMode, OmDealPackage, OmGateSettings } from "@/lib/om-types";
import type { SavedDealWorkspace } from "@/lib/screener-types";
import { fmtInt, fmtPct, fmtSignedUsd, fmtUsd, fmtX, trendGlyph } from "@/lib/format";

export const ACTIVE_OM_STORAGE_KEY = "sia_active_om_deal_v1";
const ACTIVE_OM_EVENT = "sia-active-om-change";

const DEFAULT_DEAL = bueDealRaw as unknown as OmDealPackage;

const AUDIENCE_MODES: Array<{ key: OmAudienceMode; label: string; desc: string }> = [
  {
    key: "lp_raise",
    label: "LP / Co-GP Capital-Raise OM",
    desc: "$825K SIA Target Basis · $860K All-In · $241,250 Sponsor Equity · 6 Catalysts",
  },
  {
    key: "sell_side",
    label: "Sell-Side Listing Marketing OM",
    desc: "$1.00M Asking Price · 97.6% Occupancy · 100% Storable Cash Verified · Street-Rate Upside",
  },
  {
    key: "lender_debt",
    label: "Lender / Credit Financing Package",
    desc: "$618,750 (75% LTV) · 1.43x -> 1.84x DSCR · $3,600/yr Zone AE Flood Reserve · 4 Tax Parcels",
  },
];

function subscribeStoredOm(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(ACTIVE_OM_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(ACTIVE_OM_EVENT, cb);
  };
}

function getStoredOmRaw(): string {
  try {
    return window.sessionStorage.getItem(ACTIVE_OM_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function getStoredOmServer(): string {
  return "";
}

export default function OmGeneratorClient({
  initialSavedDeals,
  dealsPersistenceMode,
}: {
  initialSavedDeals: SavedDealWorkspace[];
  dealsPersistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
}) {
  const searchParams = useSearchParams();
  const fromScreener = searchParams.get("source") === "screener";

  const storedOmRaw = useSyncExternalStore(subscribeStoredOm, getStoredOmRaw, getStoredOmServer);
  const [uploadedDeal, setUploadedDeal] = useState<OmDealPackage | null>(null);
  const [savedDeals, setSavedDeals] = useState<SavedDealWorkspace[]>(initialSavedDeals);
  const [pickerValue, setPickerValue] = useState<string>("active");

  const baseDeal = useMemo<OmDealPackage>(() => {
    if (uploadedDeal) return uploadedDeal;
    if (fromScreener && storedOmRaw) {
      try {
        const parsed = JSON.parse(storedOmRaw) as OmDealPackage;
        if (parsed && parsed.title && Array.isArray(parsed.facilities)) return parsed;
      } catch {
        // Ignore parse error and fall back to staged deal.
      }
    }
    return DEFAULT_DEAL;
  }, [uploadedDeal, fromScreener, storedOmRaw]);

  // Inline OM Narrative & Contact Editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [titleOverride, setTitleOverride] = useState("");
  const [customThesis, setCustomThesis] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [customHighlight, setCustomHighlight] = useState("");

  const deal = useMemo<OmDealPackage>(
    () => ({
      ...baseDeal,
      title: titleOverride.trim() || baseDeal.title,
      narrativeOverrides: {
        customThesis: customThesis.trim() || undefined,
        contactName: contactName.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        customHighlight: customHighlight.trim() || undefined,
      },
    }),
    [baseDeal, titleOverride, customThesis, contactName, contactEmail, contactPhone, customHighlight],
  );

  const [audience, setAudience] = useState<OmAudienceMode>("lp_raise");
  const [gates, setGates] = useState<OmGateSettings>({
    redactTenantPii: true,
    reconcileLoanPayoff: true,
    blindTeaser: false,
  });

  const [dragActive, setDragActive] = useState(false);
  const [csvPasteOpen, setCsvPasteOpen] = useState(false);
  const [csvDraft, setCsvDraft] = useState("");
  const [busyAction, setBusyAction] = useState<"docx" | "xlsx" | "parse" | "save" | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const view = useMemo(() => buildGatedOmView(deal, gates, audience), [deal, gates, audience]);

  const handleDealPicker = (val: string) => {
    setPickerValue(val);
    if (val === "bue_staged") {
      setUploadedDeal(DEFAULT_DEAL);
      setStatusMsg("Switched Active Deal to Staged BUE, LLC 4-Property Portfolio.");
      return;
    }
    const found = savedDeals.find((d) => d.id === val);
    if (found) {
      const om = found.omPackage ?? found.screenerDeal.omPackage;
      if (om) {
        setUploadedDeal(om);
        setStatusMsg(`Loaded "${found.title}" from Saved Deals Pipeline.`);
      }
    }
  };

  const handleFileIntake = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setBusyAction("parse");
    setStatusMsg("");
    try {
      const lower = file.name.toLowerCase();
      let parsed: OmDealPackage;
      if (lower.endsWith(".csv")) {
        const txt = await file.text();
        parsed = parseSiaCsvText(txt, file.name);
      } else if (lower.endsWith(".xlsx")) {
        const buf = await file.arrayBuffer();
        parsed = await parseSiaWorkbookBuffer(buf, `Uploaded: ${file.name}`);
      } else {
        throw new Error("Unsupported file type. Upload an SIA .xlsx workbook or .csv rent roll / P&L.");
      }
      setUploadedDeal(parsed);
      setPickerValue("active");
      try {
        window.sessionStorage.setItem(ACTIVE_OM_STORAGE_KEY, JSON.stringify(parsed));
        window.dispatchEvent(new Event(ACTIVE_OM_EVENT));
      } catch {
        // Ignore storage write errors.
      }
      setStatusMsg(`Parsed "${parsed.title}" (${parsed.totalUnits} units) into OM Studio.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Failed to parse uploaded deal file.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleParseCsvPaste = () => {
    if (!csvDraft.trim()) return;
    try {
      const parsed = parseSiaCsvText(csvDraft, "Pasted_SIA_Schedule.csv");
      setUploadedDeal(parsed);
      setCsvPasteOpen(false);
      setStatusMsg(`Parsed pasted CSV schedule (${parsed.totalUnits} units) into OM Studio.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Unable to parse pasted CSV.");
    }
  };

  const handleSaveOmToPipeline = async () => {
    setBusyAction("save");
    try {
      const screenerEquiv = omPackageToScreenerDeal(deal);
      const res = await fetch("/api/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: deal.id.startsWith("deal-") ? deal.id : undefined,
          title: deal.title,
          address: deal.market,
          assetClass: "Self-Storage / Commercial",
          units: deal.totalUnits,
          askingPrice: deal.askingPrice,
          offerPrice: deal.siaTargetPrice,
          screenerDeal: screenerEquiv,
          omPackage: deal,
        }),
      });
      const json = (await res.json()) as { saved?: SavedDealWorkspace; error?: string };
      if (!res.ok || !json.saved) {
        setStatusMsg(json.error || "Failed to save OM package to pipeline.");
        return;
      }
      setSavedDeals((prev) => [json.saved!, ...prev.filter((d) => d.id !== json.saved!.id)]);
      setPickerValue(json.saved.id);
      setStatusMsg(`Saved "${json.saved.title}" OM Package to Pipeline (${dealsPersistenceMode}).`);
    } catch {
      setStatusMsg("Network error saving OM Package.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async (kind: "docx" | "xlsx") => {
    setBusyAction(kind);
    setStatusMsg("");
    try {
      const endpoint = kind === "docx" ? "/api/om/export-docx" : "/api/om/export-xlsx";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deal, gates, audience }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusMsg(err.error || `Failed to export .${kind}.`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        kind === "docx"
          ? gates.blindTeaser
            ? "SIA_PreNDA_Blind_Offering_Memorandum.docx"
            : "SIA_Institutional_Offering_Memorandum.docx"
          : "SIA_OM_Financial_Supplement.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMsg(
        kind === "docx"
          ? "Downloaded editable Word (.docx) Offering Memorandum."
          : "Downloaded live-formula multi-tab (.xlsx) OM Financial Supplement.",
      );
    } catch {
      setStatusMsg(`Network error exporting .${kind}.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatusMsg(`${label} copied to clipboard.`);
    } catch {
      setStatusMsg("Clipboard blocked by browser; select and copy manually.");
    }
  };

  const handlePrintPdf = () => {
    setStatusMsg("Opening print / Save as PDF dialog for Institutional OM.");
    window.print();
  };

  const yr1PortfolioNoi = deal.facilities.reduce((a, f) => a + f.siaYr1Noi, 0);
  const yr2PortfolioNoi = deal.facilities.reduce((a, f) => a + f.siaYr2Noi, 0);
  const yr3PortfolioNoi = deal.facilities.reduce((a, f) => a + f.siaYr3Noi, 0);

  return (
    <div className="stack-lg">
      <div role="status" aria-live="polite" className="sr-only">
        {statusMsg}
      </div>

      {/* Studio Control Header (hidden on print) */}
      <header className="row-between no-print">
        <div className="stack-sm">
          <h1>Select Intelligence Analytics (SIA) — OM Studio</h1>
          <p className="muted" style={{ margin: 0 }}>
            <em>Institutional Offering Memorandum Generator · PAIO F01–F36-B · Active Deal: {deal.sourceLabel}</em>
          </p>
        </div>
        <div className="row-wrap">
          <Link href="/screener" className="btn">
            &larr; Back to Screener
          </Link>
          <button
            type="button"
            className="btn"
            disabled={busyAction === "save"}
            onClick={handleSaveOmToPipeline}
          >
            {busyAction === "save" ? "Saving..." : "Save OM Package to Pipeline"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setUploadedDeal(null);
              setPickerValue("bue_staged");
              try {
                window.sessionStorage.removeItem(ACTIVE_OM_STORAGE_KEY);
                window.dispatchEvent(new Event(ACTIVE_OM_EVENT));
              } catch {
                // Ignore storage errors.
              }
              setStatusMsg("Reset OM Studio to staged BUE, LLC 4-Property Portfolio.");
            }}
          >
            Reset to BUE, LLC Deal
          </button>
        </div>
      </header>

      {statusMsg ? (
        <div className="banner banner-info no-print" role="status">
          {statusMsg}
        </div>
      ) : null}

      {/* Active Deal Picker + Inline Narrative & Contact Editor (hidden on print) */}
      <section className="card-alt stack-md no-print" aria-label="Active deal picker and narrative editor">
        <div className="row-between">
          <div className="row-wrap" style={{ flex: "1 1 320px" }}>
            <label htmlFor="om-deal-picker" className="kpi-label">
              Active Deal Picker ({savedDeals.length} saved):
            </label>
            <select
              id="om-deal-picker"
              className="input"
              style={{ width: "auto", minWidth: 280 }}
              value={pickerValue}
              onChange={(e) => handleDealPicker(e.target.value)}
            >
              <option value="active">Current Active Deal ({deal.title})</option>
              <option value="bue_staged">Staged: BUE, LLC 4-Property Portfolio (123 Units)</option>
              {savedDeals.map((d) => (
                <option key={d.id} value={d.id}>
                  Pipeline: {d.title} ({d.units}u · {fmtUsd(d.offerPrice || d.askingPrice)})
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={editorOpen}
            onClick={() => setEditorOpen((v) => !v)}
          >
            {editorOpen ? "Hide Narrative & Contact Editor" : "Edit OM Narrative & Contact"}
          </button>
        </div>

        {editorOpen ? (
          <div className="grid-3">
            <div>
              <label htmlFor="om-edit-title" className="kpi-label">
                Deal Title Override
              </label>
              <input
                id="om-edit-title"
                className="input"
                value={titleOverride}
                onChange={(e) => setTitleOverride(e.target.value)}
                placeholder={baseDeal.title}
              />
            </div>
            <div>
              <label htmlFor="om-edit-cname" className="kpi-label">
                Sponsor / Broker Contact Name
              </label>
              <input
                id="om-edit-cname"
                className="input"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="e.g., Managing Partner"
              />
            </div>
            <div>
              <label htmlFor="om-edit-cemail" className="kpi-label">
                Contact Email
              </label>
              <input
                id="om-edit-cemail"
                className="input"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="deals@firm.com"
              />
            </div>
            <div>
              <label htmlFor="om-edit-cphone" className="kpi-label">
                Contact Phone
              </label>
              <input
                id="om-edit-cphone"
                className="input"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="(402) 555-0190"
              />
            </div>
            <div>
              <label htmlFor="om-edit-highlight" className="kpi-label">
                Custom Sponsor Highlight
              </label>
              <input
                id="om-edit-highlight"
                className="input"
                value={customHighlight}
                onChange={(e) => setCustomHighlight(e.target.value)}
                placeholder="e.g., 75% senior bank term sheet in hand"
              />
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="om-edit-thesis" className="kpi-label">
                Executive Thesis Override
              </label>
              <textarea
                id="om-edit-thesis"
                rows={3}
                className="input"
                value={customThesis}
                onChange={(e) => setCustomThesis(e.target.value)}
                placeholder="Leave blank to use audience-specific SIA synthesized thesis..."
              />
            </div>
          </div>
        ) : null}
      </section>

      {/* Intake Bar + Export Action Strip (hidden on print) */}
      <section className="card stack-md no-print" aria-label="OM Studio intake and exports">
        <div className="grid-2">
          <div
            className={`dropzone stack-sm ${dragActive ? "active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFileIntake(e.dataTransfer.files);
            }}
          >
            <strong>Upload / Drop SIA Underwriting Workbook (.xlsx) or Rent Roll (.csv)</strong>
            <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
              Staged out-of-the-box: BUE, LLC 4-Property Self-Storage Portfolio (123 Units · 25,268 SF). Drop any new
              SIA <span className="mono">.xlsx</span> or <span className="mono">.csv</span> to re-render live.
            </p>
            <div className="row-wrap" style={{ justifyContent: "center" }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv"
                className="sr-only"
                id="om-file-upload"
                onChange={(e) => handleFileIntake(e.target.files)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyAction === "parse"}
                onClick={() => fileInputRef.current?.click()}
              >
                {busyAction === "parse" ? "Parsing..." : "Upload .xlsx / .csv"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                aria-expanded={csvPasteOpen}
                onClick={() => setCsvPasteOpen((v) => !v)}
              >
                {csvPasteOpen ? "Hide CSV Paste" : "Paste CSV Schedule"}
              </button>
            </div>
            {csvPasteOpen ? (
              <div className="stack-sm" style={{ textAlign: "left", marginTop: 8 }}>
                <label htmlFor="om-csv-paste" className="kpi-label">
                  Paste CSV rows (header + data)
                </label>
                <textarea
                  id="om-csv-paste"
                  rows={4}
                  className="input mono"
                  value={csvDraft}
                  onChange={(e) => setCsvDraft(e.target.value)}
                  placeholder="UnitType,Units,InPlaceRent,AskingPrice&#10;10x20 Drive-Up,40,95,825000"
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={handleParseCsvPaste}>
                  Parse Pasted CSV
                </button>
              </div>
            ) : null}
          </div>

          {/* 4 Publication Exports */}
          <div className="stack-sm">
            <h3>Publication Exports</h3>
            <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
              All exports enforce the active Audience Mode, narrative overrides, and F21 Pre-Publication Gates below.
            </p>
            <div className="grid-2">
              <button type="button" className="btn btn-primary" onClick={handlePrintPdf}>
                &#9113; Print / Save Institutional PDF
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyAction !== null}
                onClick={() => handleDownload("docx")}
              >
                {busyAction === "docx" ? "Building .docx..." : "\u21E9 Export Word (.docx) OM"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busyAction !== null}
                onClick={() => handleDownload("xlsx")}
              >
                {busyAction === "xlsx" ? "Building .xlsx..." : "\u21E9 Export Live .xlsx Supplement"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => handleCopy("Pre-NDA Blind Teaser Email", view.preNdaEmailText)}
              >
                &#9998; Copy Pre-NDA Teaser Email
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3 Tactical Audience Modes + SIA F21 Pre-Publication Forensic & Privacy Gate Bar (hidden on print) */}
      <section className="card stack-md no-print" aria-labelledby="gates-heading">
        <div className="stack-sm">
          <h2 id="gates-heading">1. Tactical Audience Mode</h2>
          <div className="grid-3" role="radiogroup" aria-label="OM Audience Mode">
            {AUDIENCE_MODES.map((m) => {
              const active = audience === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={active ? "btn btn-primary" : "btn"}
                  style={{ flexDirection: "column", alignItems: "flex-start", textAlign: "left", height: "auto" }}
                  onClick={() => {
                    setAudience(m.key);
                    setStatusMsg(`Switched OM audience mode to ${m.label}.`);
                  }}
                >
                  <span>{m.label}</span>
                  <span style={{ fontSize: "0.8rem", fontWeight: 500, opacity: 0.9 }}>{m.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="stack-sm" style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
          <div className="row-between">
            <h2>2. SIA F21 Pre-Publication Forensic &amp; Privacy Gate Bar</h2>
            <span className="pill pill-ok">&#10004; F21 GATE ACTIVE</span>
          </div>

          <div className="grid-3">
            <div className="card-alt stack-sm">
              <div className="row-between">
                <strong>Tenant PII Redaction</strong>
                <span className={gates.redactTenantPii ? "pill pill-ok" : "pill pill-bad"}>
                  {gates.redactTenantPii ? "\u2714 ON (SAFE)" : "\u26A0 OFF (PII EXPOSED)"}
                </span>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: "0.84rem" }}>
                Redacts 14 individual tenant names in Delinquency Ledger (<span className="mono">Tenant 01 [4-Unit Concentration]</span>, etc.) while keeping unit #, SF, {fmtUsd(deal.delinquentTotalBalance)} total &amp; Iowa Code Ch. 578A remedies.
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={gates.redactTenantPii}
                className={gates.redactTenantPii ? "btn btn-primary btn-sm" : "btn btn-sm"}
                onClick={() => {
                  setGates((g) => {
                    const next = !g.redactTenantPii;
                    setStatusMsg(`Tenant PII Redaction ${next ? "enabled" : "disabled"}.`);
                    return { ...g, redactTenantPii: next };
                  });
                }}
              >
                {gates.redactTenantPii ? "PII Redaction: ON" : "PII Redaction: OFF"}
              </button>
            </div>

            <div className="card-alt stack-sm">
              <div className="row-between">
                <strong>Yr 10 Loan-Payoff Reconciliation</strong>
                <span className={gates.reconcileLoanPayoff ? "pill pill-ok" : "pill pill-warn"}>
                  {gates.reconcileLoanPayoff ? "\u2714 RECONCILED (-$483K)" : "\u25B2 RAW (+$483K BUG)"}
                </span>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: "0.84rem" }}>
                Fixes workbook sign error adding <span className="mono">+{fmtUsd(deal.dcfSummary.loanPayoffAtExit)}</span> instead of deducting{" "}
                <span className="mono">&minus;{fmtUsd(deal.dcfSummary.loanPayoffAtExit)}</span> at exit:{" "}
                <strong>{fmtUsd(deal.dcfSummary.yr10LeveredCfReconciled)}</strong> Yr 10 CF /{" "}
                <strong>{fmtPct(deal.dcfSummary.leveredIrrReconciled, 2)}</strong> IRR /{" "}
                <strong>{fmtX(deal.dcfSummary.leveredEmReconciled)}</strong> EM.
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={gates.reconcileLoanPayoff}
                className={gates.reconcileLoanPayoff ? "btn btn-primary btn-sm" : "btn btn-sm"}
                onClick={() => {
                  setGates((g) => {
                    const next = !g.reconcileLoanPayoff;
                    setStatusMsg(`Year 10 Loan-Payoff Sign Reconciliation ${next ? "ON (reconciled)" : "OFF (raw workbook)"}.`);
                    return { ...g, reconcileLoanPayoff: next };
                  });
                }}
              >
                {gates.reconcileLoanPayoff ? "View: Reconciled (Default)" : "View: Raw Uploaded"}
              </button>
            </div>

            <div className="card-alt stack-sm">
              <div className="row-between">
                <strong>Pre-NDA Blind Teaser</strong>
                <span className={gates.blindTeaser ? "pill pill-info" : "pill"}>
                  {gates.blindTeaser ? "\u25C6 BLIND (ON)" : "NAMED (OFF)"}
                </span>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: "0.84rem" }}>
                Anonymizes street addresses, entity name, and parcel IDs for pre-NDA outbound blasts.
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={gates.blindTeaser}
                className={gates.blindTeaser ? "btn btn-primary btn-sm" : "btn btn-sm"}
                onClick={() => {
                  setGates((g) => {
                    const next = !g.blindTeaser;
                    setStatusMsg(`Pre-NDA Blind Teaser mode ${next ? "ON" : "OFF"}.`);
                    return { ...g, blindTeaser: next };
                  });
                }}
              >
                {gates.blindTeaser ? "Blind Teaser: ON" : "Blind Teaser: OFF"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 1-Click Copy Email Boxes (hidden on print) */}
      <section className="grid-2 no-print" aria-label="Outbound email templates">
        <div className="card stack-sm">
          <div className="row-between">
            <h3>Pre-NDA Blind Teaser Email</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleCopy("Pre-NDA Blind Teaser Email", view.preNdaEmailText)}
            >
              Copy Teaser Email
            </button>
          </div>
          <pre className="copy-block">{view.preNdaEmailText}</pre>
        </div>

        <div className="card stack-sm">
          <div className="row-between">
            <h3>Post-NDA LP / Buyer Cover Note</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleCopy("Post-NDA Cover Note", view.postNdaCoverNote)}
            >
              Copy Cover Note
            </button>
          </div>
          <pre className="copy-block">{view.postNdaCoverNote}</pre>
        </div>
      </section>

      {/* INSTITUTIONAL PUBLICATION OM PREVIEW */}
      <article className="stack-lg om-publication" aria-label="Institutional Offering Memorandum Preview">
        {/* Section 1: Cover Block */}
        <section className="card stack-md print-section">
          <div className="row-between">
            <span className="pill pill-info">SELECT INTELLIGENCE ANALYTICS (SIA) · PAIO F01–F36-B</span>
            <span className="pill">AS OF {deal.asOfDate}</span>
          </div>
          <div className="stack-sm">
            <div className="kpi-label">{view.audienceSubtitle}</div>
            <h2 style={{ fontSize: "clamp(1.5rem, 2.6vw, 2.1rem)" }}>{view.displayTitle}</h2>
            <p className="muted" style={{ margin: 0, fontSize: "1rem" }}>
              {view.displayEntity} · {view.displayMarket} · {deal.totalUnits} Total Units ·{" "}
              {fmtInt(deal.grossSqft)} Assessor SF ({fmtInt(deal.netRentableSqft)} NRSF)
            </p>
            {deal.narrativeOverrides?.contactName || deal.narrativeOverrides?.contactEmail ? (
              <p style={{ margin: 0, fontSize: "0.9rem" }}>
                <strong>Deal Contact:</strong> {deal.narrativeOverrides.contactName || "Sponsor Team"}{" "}
                {deal.narrativeOverrides.contactEmail ? `· ${deal.narrativeOverrides.contactEmail}` : ""}{" "}
                {deal.narrativeOverrides.contactPhone ? `· ${deal.narrativeOverrides.contactPhone}` : ""}
              </p>
            ) : null}
            {deal.narrativeOverrides?.customHighlight ? (
              <div className="pill pill-ok">{deal.narrativeOverrides.customHighlight}</div>
            ) : null}
          </div>
          <div className="grid-4">
            <div className="card-alt stack-sm">
              <span className="kpi-label">{view.headlineBasisLabel}</span>
              <span className="kpi-value">{fmtUsd(view.headlineBasisValue)}</span>
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                {fmtUsd(view.headlineBasisValue / Math.max(1, deal.totalUnits))}/unit · $
                {(view.headlineBasisValue / Math.max(1, deal.grossSqft)).toFixed(2)}/SF
              </span>
            </div>
            <div className="card-alt stack-sm">
              <span className="kpi-label">
                {audience === "sell_side"
                  ? "Physical Occupancy"
                  : audience === "lender_debt"
                    ? "Yr 1 -> Yr 2 DSCR"
                    : "All-In Cost / Sponsor Equity"}
              </span>
              <span className="kpi-value">
                {audience === "sell_side"
                  ? fmtPct(deal.physicalOccupancyPct, 1)
                  : audience === "lender_debt"
                    ? `${(deal.dcfYears[1]?.dscr ?? 1.43).toFixed(2)}x -> ${(deal.dcfYears[2]?.dscr ?? 1.84).toFixed(2)}x`
                    : `${fmtUsd(deal.allInCost)}`}
              </span>
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                {audience === "sell_side"
                  ? "100% Storable Easy Cash Verified"
                  : audience === "lender_debt"
                    ? `Flood Reserve ${fmtUsd(deal.floodInsuranceBudget)}/yr incl.`
                    : `Sponsor Equity: ${fmtUsd(deal.sponsorEquity)}`}
              </span>
            </div>
            <div className="card-alt stack-sm">
              <span className="kpi-label">Normalized Yr 1 &rarr; Yr 2 NOI</span>
              <span className="kpi-value">{fmtUsd(yr2PortfolioNoi)}</span>
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                Yr 1: {fmtUsd(yr1PortfolioNoi)} · Yr 3 Target: {fmtUsd(yr3PortfolioNoi)}
              </span>
            </div>
            <div className="card-alt stack-sm">
              <span className="kpi-label">
                10-Yr Levered Return ({gates.reconcileLoanPayoff ? "Reconciled" : "Raw"})
              </span>
              <span className="kpi-value">{fmtPct(view.leveredIrr, 2)} IRR</span>
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                Equity Multiple: {fmtX(view.leveredEm)} · Self-Mgmt: {fmtPct(view.selfManagedIrr, 2)}
              </span>
            </div>
          </div>
        </section>

        {/* Section 2: Executive Thesis & Return Matrix */}
        <section className="card stack-md print-section" aria-labelledby="om-exec-heading">
          <h2 id="om-exec-heading">1. Executive Thesis &amp; Return Matrix</h2>
          <p style={{ margin: 0 }}>
            {deal.narrativeOverrides?.customThesis
              ? deal.narrativeOverrides.customThesis
              : audience === "sell_side"
                ? `Offered at ${fmtUsd(deal.askingPrice)} (${fmtUsd(deal.askingPrice / Math.max(1, deal.totalUnits))}/unit), ${view.displayTitle} delivers ${(deal.physicalOccupancyPct * 100).toFixed(1)}% physical occupancy and immediate upside from market street-rate normalization.`
                : audience === "lender_debt"
                  ? `Structured on ${fmtUsd(deal.loanPrincipal)} senior debt (${Math.round(deal.ltv * 100)}% LTV on ${fmtUsd(deal.siaTargetPrice)} target basis, ${(deal.interestRate * 100).toFixed(2)}% fixed, ${deal.amortYears}-year amortization), covering debt service at ${(deal.dcfYears[1]?.dscr ?? 1.43).toFixed(2)}x in Year 1 and ${(deal.dcfYears[2]?.dscr ?? 1.84).toFixed(2)}x in Year 2.`
                  : `Targeting a ${fmtUsd(deal.siaTargetPrice)} acquisition basis (${fmtUsd(deal.allInCost)} all-in capitalized cost; ${fmtUsd(deal.sponsorEquity)} sponsor equity), SIA underwriting projects a 10-year reconciled levered IRR of ${fmtPct(view.leveredIrr, 2)} (${fmtX(view.leveredEm)} equity multiple).`}
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <caption>Executive Return &amp; Credit Metrics</caption>
              <thead>
                <tr>
                  <th scope="col">Performance / Credit Metric</th>
                  <th scope="col" className="num">
                    At {fmtUsd(deal.askingPrice)} Ask
                  </th>
                  {!view.hideBuyerCeilings ? (
                    <th scope="col" className="num">
                      At {fmtUsd(deal.siaTargetPrice)} SIA Target
                    </th>
                  ) : null}
                  <th scope="col" className="num">
                    Self-Managed Upside
                  </th>
                  <th scope="col">Hurdle</th>
                  <th scope="col">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {deal.returnMatrix.map((row) => (
                  <tr key={row.metric}>
                    <td>
                      <strong>{row.metric}</strong>
                    </td>
                    <td className="num">{row.atAsk}</td>
                    {!view.hideBuyerCeilings ? <td className="num">{row.atTarget}</td> : null}
                    <td className="num">{row.selfManaged}</td>
                    <td>{row.hurdle}</td>
                    <td>
                      <span
                        className={
                          row.verdict.toLowerCase().includes("fail") && !view.hideBuyerCeilings
                            ? "pill pill-bad"
                            : "pill pill-ok"
                        }
                      >
                        {view.hideBuyerCeilings && row.verdict.toLowerCase().includes("fail")
                          ? "Value-Add Upside"
                          : row.verdict}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 3: Facility Allocation Table */}
        <section className="card stack-md print-section" aria-labelledby="om-fac-heading">
          <h2 id="om-fac-heading">2. Portfolio Facility Breakdown &amp; Allocation</h2>
          <div className="table-wrap">
            <table className="data-table">
              <caption>Facility-level unit counts, square footage, basis allocation, and NOI</caption>
              <thead>
                <tr>
                  <th scope="col">Facility &amp; Address</th>
                  <th scope="col" className="num">
                    Units
                  </th>
                  <th scope="col" className="num">
                    Gross SF
                  </th>
                  <th scope="col" className="num">
                    NRSF
                  </th>
                  <th scope="col" className="num">
                    {audience === "sell_side" ? "Allocated Ask" : "SIA Target Alloc."}
                  </th>
                  <th scope="col" className="num">
                    Seller / Yr 1 NOI
                  </th>
                  <th scope="col" className="num">
                    SIA Yr 2 NOI
                  </th>
                </tr>
              </thead>
              <tbody>
                {deal.facilities.map((f) => (
                  <tr key={f.index}>
                    <td>
                      <strong>{gates.blindTeaser ? f.blindName : `${f.name} (${f.address})`}</strong>
                    </td>
                    <td className="num">{fmtInt(f.units)}</td>
                    <td className="num">{fmtInt(f.grossSqft)}</td>
                    <td className="num">{fmtInt(f.nrsf)}</td>
                    <td className="num">
                      {fmtUsd(audience === "sell_side" ? f.sellerAsk : f.siaTargetAllocation)}
                    </td>
                    <td className="num">{fmtUsd(f.seller2026Noi)}</td>
                    <td className="num">{fmtUsd(f.siaYr2Noi)}</td>
                  </tr>
                ))}
                <tr className="row-total">
                  <td>PORTFOLIO TOTAL ({deal.facilities.length} SITES)</td>
                  <td className="num">{fmtInt(deal.totalUnits)}</td>
                  <td className="num">{fmtInt(deal.grossSqft)}</td>
                  <td className="num">{fmtInt(deal.netRentableSqft)}</td>
                  <td className="num">
                    {fmtUsd(audience === "sell_side" ? deal.askingPrice : deal.siaTargetPrice)}
                  </td>
                  <td className="num">
                    {fmtUsd(deal.facilities.reduce((a, f) => a + f.seller2026Noi, 0))}
                  </td>
                  <td className="num">{fmtUsd(yr2PortfolioNoi)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 4: Core Forensic Findings */}
        <section className="card stack-md print-section" aria-labelledby="om-findings-heading">
          <h2 id="om-findings-heading">3. Core SIA Value-Creation Catalysts &amp; Forensic Findings</h2>
          <div className="grid-2">
            {deal.forensicFindings.map((item) => (
              <div key={item.id} className="card-alt stack-sm">
                <div className="row-between">
                  <span className="pill pill-info">CATALYST {item.id}</span>
                </div>
                <h3>{item.title}</h3>
                <p style={{ margin: 0, fontSize: "0.9rem" }}>
                  {gates.blindTeaser ? item.blindSummary : item.summary}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Section 5: P&L Reconstruction & Storable Easy */}
        <section className="card stack-md print-section" aria-labelledby="om-pnl-heading">
          <h2 id="om-pnl-heading">4. Forensic P&amp;L Reconstruction &amp; Cash Verification</h2>
          <div className="table-wrap">
            <table className="data-table">
              <caption>Seller Reported vs. SIA Normalized Portfolio P&amp;L</caption>
              <thead>
                <tr>
                  <th scope="col">Line Item</th>
                  <th scope="col" className="num">
                    Seller / Pro Forma
                  </th>
                  <th scope="col" className="num">
                    SIA Yr 1 Norm.
                  </th>
                  <th scope="col" className="num">
                    SIA Yr 2 Stab.
                  </th>
                  <th scope="col" className="num">
                    SIA Yr 3 Target
                  </th>
                </tr>
              </thead>
              <tbody>
                {deal.pnlRows.map((row) => (
                  <tr key={row.lineItem} className={row.category === "total" ? "row-total" : undefined}>
                    <td>{row.lineItem}</td>
                    <td className="num">
                      {row.seller2026 === null
                        ? "—"
                        : row.category === "ratio"
                          ? fmtPct(row.seller2026, 1)
                          : fmtUsd(row.seller2026)}
                    </td>
                    <td className="num">
                      {row.siaYr1 === null
                        ? "—"
                        : row.category === "ratio"
                          ? fmtPct(row.siaYr1, 1)
                          : fmtUsd(row.siaYr1)}
                    </td>
                    <td className="num">
                      {row.siaYr2 === null
                        ? "—"
                        : row.category === "ratio"
                          ? fmtPct(row.siaYr2, 1)
                          : fmtUsd(row.siaYr2)}
                    </td>
                    <td className="num">
                      {row.siaYr3 === null
                        ? "—"
                        : row.category === "ratio"
                          ? fmtPct(row.siaYr3, 1)
                          : fmtUsd(row.siaYr3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {deal.storableRecon.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <caption>Storable Easy Management Summary Cash Verification (Jan 1 – Oct 28, 2026)</caption>
                <thead>
                  <tr>
                    <th scope="col">Account</th>
                    <th scope="col" className="num">
                      10-Mo Cash/Check
                    </th>
                    <th scope="col" className="num">
                      10-Mo ACH/CC
                    </th>
                    <th scope="col" className="num">
                      10-Mo Total
                    </th>
                    <th scope="col" className="num">
                      Annualized (12/10x)
                    </th>
                    <th scope="col" className="num">
                      Variance
                    </th>
                    <th scope="col">Conclusion</th>
                  </tr>
                </thead>
                <tbody>
                  {deal.storableRecon.map((r) => (
                    <tr key={r.account} className={r.account.includes("TOTAL") ? "row-total" : undefined}>
                      <td>{gates.blindTeaser ? r.blindAccount : r.account}</td>
                      <td className="num">{fmtUsd(r.cashCheck)}</td>
                      <td className="num">{fmtUsd(r.electronicAch)}</td>
                      <td className="num">{fmtUsd(r.ytd10MoTotal)}</td>
                      <td className="num">{fmtUsd(r.annualizedRunRate)}</td>
                      <td className="num">{fmtSignedUsd(r.variance)}</td>
                      <td>{r.conclusion}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        {/* Section 6: Unit Mix & Regional Comps */}
        {deal.unitMix.length > 0 ? (
          <section className="card stack-md print-section" aria-labelledby="om-mix-heading">
            <h2 id="om-mix-heading">5. Master Unit Mix ({deal.totalUnits} Units) &amp; Regional Comp Grid</h2>
            <div className="table-wrap">
              <table className="data-table">
                <caption>Unit Mix Summary &amp; In-Place vs. Standard vs. SIA Target Street Rates</caption>
                <thead>
                  <tr>
                    <th scope="col">Facility / Group</th>
                    <th scope="col">Unit Type</th>
                    <th scope="col" className="num">
                      Units
                    </th>
                    <th scope="col" className="num">
                      Occ %
                    </th>
                    <th scope="col" className="num">
                      NRSF
                    </th>
                    <th scope="col" className="num">
                      In-Place Avg
                    </th>
                    <th scope="col" className="num">
                      Std Rate
                    </th>
                    <th scope="col" className="num">
                      SIA Target
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {deal.unitMix.map((u, idx) => (
                    <tr key={`${u.facility}-${u.unitGroup}-${idx}`} className={u.isSubtotal ? "row-total" : undefined}>
                      <td>
                        {gates.blindTeaser
                          ? u.facility
                              .replace(/Willow Park.*/i, "Facility A")
                              .replace(/Secure Storage.*9th.*/i, "Facility B")
                              .replace(/Secure Storage.*6th.*/i, "Facility C")
                              .replace(/Secure Storage.*12th.*/i, "Facility D")
                          : u.facility}
                      </td>
                      <td>{u.unitType || u.unitGroup}</td>
                      <td className="num">{fmtInt(u.totalUnits)}</td>
                      <td className="num">{fmtPct(u.occPct, 1)}</td>
                      <td className="num">{fmtInt(u.totalNrsf)}</td>
                      <td className="num">{fmtUsd(u.inPlaceAvgRent)}</td>
                      <td className="num">{fmtUsd(u.stdRate)}</td>
                      <td className="num">{fmtUsd(u.siaTargetRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {deal.regionalComps.length > 0 ? (
              <div className="table-wrap">
                <table className="data-table">
                  <caption>Regional Self-Storage Street Rate Benchmarks</caption>
                  <thead>
                    <tr>
                      <th scope="col">Competitor / Benchmark</th>
                      <th scope="col">Location</th>
                      <th scope="col" className="num">
                        6&apos;x9&apos; / 5&apos;x10&apos;
                      </th>
                      <th scope="col" className="num">
                        8&apos;x20&apos;
                      </th>
                      <th scope="col" className="num">
                        10&apos;x20&apos;
                      </th>
                      <th scope="col" className="num">
                        10&apos;x24&apos;
                      </th>
                      <th scope="col" className="num">
                        11&apos;x30&apos;
                      </th>
                      <th scope="col" className="num">
                        Outdoor
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {deal.regionalComps.map((c) => (
                      <tr key={c.facility}>
                        <td>
                          <strong>{c.facility}</strong>
                        </td>
                        <td>{c.location}</td>
                        <td className="num">{fmtUsd(c.rate5x10)}</td>
                        <td className="num">{fmtUsd(c.rate8x20)}</td>
                        <td className="num">{fmtUsd(c.rate10x20)}</td>
                        <td className="num">{fmtUsd(c.rate10x24)}</td>
                        <td className="num">{fmtUsd(c.rate11x30)}</td>
                        <td className="num">{fmtUsd(c.rateOutdoor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Section 7: 10-Yr DCF Table */}
        <section className="card stack-md print-section" aria-labelledby="om-dcf-heading">
          <div className="row-between">
            <h2 id="om-dcf-heading">6. 10-Year Institutional DCF Schedule</h2>
            <span className={gates.reconcileLoanPayoff ? "pill pill-ok" : "pill pill-warn"}>
              {gates.reconcileLoanPayoff
                ? `\u2714 EXIT PAYOFF DEDUCTED (-${fmtUsd(view.loanPayoffAtExit)})`
                : `\u25B2 RAW WORKBOOK (+${fmtUsd(view.loanPayoffAtExit)} SIGN BUG)`}
            </span>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <caption>
                10-Year Levered &amp; Unlevered Cash Flow Model (Yr 10 Levered CF: {fmtUsd(view.yr10LeveredCf)} · IRR:{" "}
                {fmtPct(view.leveredIrr, 2)} · EM: {fmtX(view.leveredEm)})
              </caption>
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col" className="num">
                    EGI
                  </th>
                  <th scope="col" className="num">
                    Total OpEx
                  </th>
                  <th scope="col" className="num">
                    NOI
                  </th>
                  <th scope="col" className="num">
                    Debt Service
                  </th>
                  <th scope="col" className="num">
                    Exit Proceeds
                  </th>
                  <th scope="col" className="num">
                    Loan Payoff
                  </th>
                  <th scope="col" className="num">
                    Total Levered CF
                  </th>
                  <th scope="col" className="num">
                    DSCR
                  </th>
                </tr>
              </thead>
              <tbody>
                {deal.dcfYears.map((y) => {
                  const levCf = gates.reconcileLoanPayoff ? y.totalLeveredCfReconciled : y.totalLeveredCfRaw;
                  const payoffDisp =
                    y.year === 10
                      ? gates.reconcileLoanPayoff
                        ? -Math.abs(y.loanPayoffRawWorkbook)
                        : Math.abs(y.loanPayoffRawWorkbook)
                      : 0;
                  return (
                    <tr key={y.year} className={y.year === 10 ? "row-total" : undefined}>
                      <td>
                        <strong>{y.label}</strong>
                      </td>
                      <td className="num">{fmtUsd(y.egi)}</td>
                      <td className="num">{fmtUsd(y.totalOpex)}</td>
                      <td className="num">{fmtUsd(y.noi)}</td>
                      <td className="num">{fmtUsd(y.debtService)}</td>
                      <td className="num">{fmtUsd(y.exitProceedsNet)}</td>
                      <td className="num">{payoffDisp === 0 ? "—" : fmtSignedUsd(payoffDisp)}</td>
                      <td className="num">{fmtSignedUsd(levCf)}</td>
                      <td className="num">{y.dscr ? fmtX(y.dscr) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 8: Tax Rollback & Flood Zone */}
        {deal.taxParcels.length > 0 ? (
          <section className="card stack-md print-section" aria-labelledby="om-tax-heading">
            <h2 id="om-tax-heading">
              7. Tax Rollback Assessment Moat &amp; FEMA Flood Zone Analysis
            </h2>
            <div className="table-wrap">
              <table className="data-table">
                <caption>Commercial Tax Parcels &amp; FEMA Flood Risk</caption>
                <thead>
                  <tr>
                    <th scope="col">Parcel</th>
                    <th scope="col">Parcel ID</th>
                    <th scope="col" className="num">
                      2025 Assessed
                    </th>
                    <th scope="col" className="num">
                      YoY Surge
                    </th>
                    <th scope="col" className="num">
                      Tier-1 (44.53%)
                    </th>
                    <th scope="col" className="num">
                      Net Taxable
                    </th>
                    <th scope="col" className="num">
                      Tax + Drainage
                    </th>
                    <th scope="col">FEMA Zone</th>
                    <th scope="col" className="num">
                      SIA DOV Target
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {deal.taxParcels.map((p) => (
                    <tr key={p.parcelId}>
                      <td>
                        <strong>{gates.blindTeaser ? p.blindName : p.propertyName}</strong>
                      </td>
                      <td className="mono">{gates.blindTeaser ? "REDACTED" : p.parcelId}</td>
                      <td className="num">{fmtUsd(p.assessed2025)}</td>
                      <td className="num">
                        {trendGlyph(p.yoySurgePct)} {fmtPct(p.yoySurgePct, 1)}
                      </td>
                      <td className="num">{fmtUsd(p.tier1RollbackCap)}</td>
                      <td className="num">{fmtUsd(p.netTaxable2025)}</td>
                      <td className="num">{fmtUsd(p.taxPlusDrainage)}</td>
                      <td>
                        <span className="pill pill-warn">&#9650; {p.femaFloodZone}</span>
                      </td>
                      <td className="num">{fmtUsd(p.siaDovTarget)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* Section 9: Tri-Case & Cap-Rate Matrix */}
        {!view.hideBuyerCeilings && deal.triCase.length > 0 ? (
          <section className="card stack-md print-section" aria-labelledby="om-tricase-heading">
            <h2 id="om-tricase-heading">8. SIA F36-B Tri-Case Scenario &amp; Cap-Rate Sensitivity Matrix</h2>
            <div className="table-wrap">
              <table className="data-table">
                <caption>Probability-Weighted Tri-Case Underwriting</caption>
                <thead>
                  <tr>
                    <th scope="col">Scenario</th>
                    <th scope="col" className="num">
                      Weight
                    </th>
                    <th scope="col" className="num">
                      Price
                    </th>
                    <th scope="col" className="num">
                      Yr 2 NOI
                    </th>
                    <th scope="col" className="num">
                      Yr 2 DSCR
                    </th>
                    <th scope="col" className="num">
                      Yr 2 CoC
                    </th>
                    <th scope="col" className="num">
                      10-Yr IRR
                    </th>
                    <th scope="col" className="num">
                      Equity Multiple
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {deal.triCase.map((t, idx) => {
                    const isBase = idx === 1 || deal.triCase.length === 1;
                    const irr = isBase ? view.leveredIrr : t.irr10YrReconciled;
                    const em = isBase ? view.leveredEm : t.emReconciled;
                    return (
                      <tr key={t.name}>
                        <td>
                          <strong>{t.name}</strong>
                        </td>
                        <td className="num">{fmtPct(t.weight, 0)}</td>
                        <td className="num">{fmtUsd(t.purchasePrice)}</td>
                        <td className="num">{fmtUsd(t.yr2Noi)}</td>
                        <td className="num">{fmtX(t.yr2Dscr)}</td>
                        <td className="num">{fmtPct(t.yr2Coc, 1)}</td>
                        <td className="num">{fmtPct(irr, 2)}</td>
                        <td className="num">{fmtX(em)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {deal.capRateMatrix.length > 0 ? (
              <div className="table-wrap">
                <table className="data-table">
                  <caption>Sub-Portfolio Valuation Across Target Cap Rates (7.5%–10.0%)</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="num">
                        Cap Rate
                      </th>
                      <th scope="col" className="num">
                        Willow Yr 2
                      </th>
                      <th scope="col" className="num">
                        9th St Yr 2
                      </th>
                      <th scope="col" className="num">
                        6th St Yr 2
                      </th>
                      <th scope="col" className="num">
                        12th St Yr 2
                      </th>
                      <th scope="col" className="num">
                        3-Prop Core
                      </th>
                      <th scope="col" className="num">
                        4-Prop Yr 1
                      </th>
                      <th scope="col" className="num">
                        4-Prop Yr 2
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {deal.capRateMatrix.map((c) => (
                      <tr key={c.capRate}>
                        <td className="num">
                          <strong>{fmtPct(c.capRate, 1)}</strong>
                        </td>
                        <td className="num">{fmtUsd(c.willowYr2)}</td>
                        <td className="num">{fmtUsd(c.ninthYr2)}</td>
                        <td className="num">{fmtUsd(c.sixthYr2)}</td>
                        <td className="num">{fmtUsd(c.twelfthYr2)}</td>
                        <td className="num">{fmtUsd(c.threePropCore)}</td>
                        <td className="num">{fmtUsd(c.fourPropYr1)}</td>
                        <td className="num">{fmtUsd(c.fourPropYr2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Section 10: Delinquency Audit Ledger + SIA Disclaimers */}
        <section className="card stack-md print-section" aria-labelledby="om-delinq-heading">
          <div className="row-between">
            <h2 id="om-delinq-heading">
              9. Delinquency &amp; Statutory Audit Ledger ({deal.delinquentUnitsCount} Units ·{" "}
              {fmtUsd(deal.delinquentTotalBalance)} Past Due)
            </h2>
            <span className={gates.redactTenantPii ? "pill pill-ok" : "pill pill-bad"}>
              {gates.redactTenantPii ? "\u2714 TENANT PII REDACTED" : "\u26A0 TENANT PII VISIBLE"}
            </span>
          </div>

          {deal.delinquencies.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <caption>Delinquent Units, SF, Balances &amp; Statutory Lien Remedies</caption>
                <thead>
                  <tr>
                    <th scope="col">Facility</th>
                    <th scope="col">Unit #</th>
                    <th scope="col">Size (SF)</th>
                    <th scope="col">Tenant</th>
                    <th scope="col" className="num">
                      Contract
                    </th>
                    <th scope="col" className="num">
                      Std Rate
                    </th>
                    <th scope="col" className="num">
                      Past Due
                    </th>
                    <th scope="col">Action Plan &amp; Remedy</th>
                  </tr>
                </thead>
                <tbody>
                  {deal.delinquencies.map((d) => (
                    <tr key={`${d.index}-${d.unitNumber}`}>
                      <td>{gates.blindTeaser ? d.blindFacility : d.facility}</td>
                      <td>{d.unitNumber}</td>
                      <td>
                        {d.unitSize} ({d.nrsf} SF)
                      </td>
                      <td>
                        <strong>{gates.redactTenantPii ? d.redactedTenantLabel : d.rawTenantName}</strong>
                      </td>
                      <td className="num">{fmtUsd(d.contractRate)}</td>
                      <td className="num">{fmtUsd(d.stdRate)}</td>
                      <td className="num">{fmtUsd(d.pastDueBalance)}</td>
                      <td style={{ fontSize: "0.84rem" }}>{d.remedy}</td>
                    </tr>
                  ))}
                  <tr className="row-total">
                    <td>TOTAL ({deal.delinquentUnitsCount} UNITS)</td>
                    <td>11.4%</td>
                    <td>{fmtInt(deal.delinquentTotalSf)} SF</td>
                    <td>Unlocked: {fmtUsd(deal.delinquencyUnlockedRentAnnual)}/yr</td>
                    <td className="num">
                      {fmtUsd(deal.delinquencies.reduce((a, d) => a + d.contractRate, 0))}
                    </td>
                    <td className="num">
                      {fmtUsd(deal.delinquencies.reduce((a, d) => a + d.stdRate, 0))}
                    </td>
                    <td className="num">{fmtUsd(deal.delinquentTotalBalance)}</td>
                    <td>Iowa Code Ch. 578A Lien Cleanout</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              No unit-level delinquency ledger uploaded for this deal; tenant PII gate remains armed.
            </p>
          )}

          <div className="disclaimer-box" role="note">
            <strong>Confidentiality &amp; Mandatory SIA Non-Advisory Notice:</strong> This Offering Memorandum package was
            generated by Select Intelligence Analytics (SIA) (PAIO F01–F36-B). SIA provides automated financial
            aggregation and informational underwriting software only and is not a registered investment adviser,
            broker-dealer, licensed real estate brokerage, appraiser, lender, or law firm. Recipients must independently
            verify all county records, rent rolls, flood zone determinations, and statutory lien requirements prior to
            entering any binding agreement.
          </div>
        </section>
      </article>
    </div>
  );
}
