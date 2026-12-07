"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import bueDealRaw from "@/data/bue_llc_deal.json";
import { SAMPLE_DEAL, type EpistemicTag } from "@/lib/sample-screener";
import { type ScreenerWorkspacePayload } from "@/lib/live-data";
import type { OmDealPackage } from "@/lib/om-types";
import type { SavedDealWorkspace, ScreenerDeal } from "@/lib/screener-types";
import {
  buildScreenerDealFromFinancials,
  omPackageToScreenerDeal,
  screenerDealToOmPackage,
} from "@/lib/screener-engine";
import { ACTIVE_OM_STORAGE_KEY } from "@/components/OmGeneratorClient";
import {
  cocStatus,
  debtYieldStatus,
  DEFAULT_DEBT,
  dscrStatus,
  priceGuidance,
  runWhatIf,
} from "@/lib/underwriting";
import { fmtInt, fmtPct, fmtSignedUsd, fmtUsd, fmtX, trendGlyph } from "@/lib/format";

const SCREEN_EMAIL = process.env.NEXT_PUBLIC_SCREEN_EMAIL || "screen@your-sia-domain.example";

const DEFAULT_TEMPLATE_DEAL: ScreenerDeal = {
  ...SAMPLE_DEAL,
  sourceType: "sample",
  sourceLabel: "Sample Template (Upload VDR or Enter Deal Below)",
  extractionMethod: "Default Illustration",
};

function epistemicPillClass(tag: EpistemicTag): string {
  if (tag === "VERIFIED") return "pill pill-ok";
  if (tag === "DD GATE") return "pill pill-bad";
  return "pill pill-warn";
}

function epistemicGlyph(tag: EpistemicTag): string {
  if (tag === "VERIFIED") return "\u2714";
  if (tag === "DD GATE") return "\u26A0";
  return "\u25C6";
}

function statusPillClass(label: "PASS" | "WATCH" | "FAIL"): string {
  if (label === "PASS") return "pill pill-ok";
  if (label === "WATCH") return "pill pill-warn";
  return "pill pill-bad";
}

export default function ScreenerClient({
  liveData,
  initialSavedDeals,
  dealsPersistenceMode,
}: {
  liveData: ScreenerWorkspacePayload;
  initialSavedDeals: SavedDealWorkspace[];
  dealsPersistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
}) {
  const { provenance, macro, corpus } = liveData;
  const searchParams = useSearchParams();
  const router = useRouter();

  const handoffAddress = searchParams.get("address");
  const handoffType = searchParams.get("propertyType");
  const handoffPriceRaw = Number(searchParams.get("price"));
  const handoffUnitsRaw = Number(searchParams.get("units"));
  const handoffNotes = searchParams.get("notes") || "";
  const handoffSignalId = searchParams.get("signalId") || "";

  const initialActiveDeal = useMemo<ScreenerDeal>(() => {
    if (handoffAddress) {
      const ask = Number.isFinite(handoffPriceRaw) && handoffPriceRaw >= 100_000 ? handoffPriceRaw : 2_500_000;
      const units = Number.isFinite(handoffUnitsRaw) && handoffUnitsRaw > 0 ? handoffUnitsRaw : 24;
      const gross = Math.round(ask * 0.14);
      return buildScreenerDealFromFinancials({
        id: handoffSignalId ? `sig-${handoffSignalId}` : "handoff-active",
        sourceType: "handoff",
        sourceLabel: `SIA Signal Handoff (${handoffAddress})`,
        extractionMethod: "Signal Handoff Baseline",
        propertyName: handoffAddress.split(",")[0] || handoffAddress,
        address: handoffAddress,
        propertyType: handoffType || "Commercial",
        units,
        askingPrice: ask,
        grossIncome: gross,
        operatingExpenses: Math.round(gross * 0.42),
        citationPrefix: "[SIA Signal Record]",
        fieldNotes: handoffNotes || undefined,
        sourceSignalId: handoffSignalId || undefined,
      });
    }
    return DEFAULT_TEMPLATE_DEAL;
  }, [handoffAddress, handoffType, handoffPriceRaw, handoffUnitsRaw, handoffNotes, handoffSignalId]);

  const [activeDeal, setActiveDeal] = useState<ScreenerDeal>(initialActiveDeal);
  const [savedDeals, setSavedDeals] = useState<SavedDealWorkspace[]>(initialSavedDeals);
  const [selectedSavedId, setSelectedSavedId] = useState<string>("");

  // 4 Thumb-Friendly What-If Sliders synced to activeDeal
  const [offerPrice, setOfferPrice] = useState<number>(initialActiveDeal.askingPrice);
  const [interestRate, setInterestRate] = useState<number>(initialActiveDeal.defaultInterestRate);
  const [exitCap, setExitCap] = useState<number>(initialActiveDeal.defaultExitCap);
  const [haircut, setHaircut] = useState<number>(initialActiveDeal.defaultHaircut);

  // Manual Entry Form state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    propertyName: "",
    address: "",
    propertyType: "Multifamily",
    askingPrice: "3200000",
    units: "32",
    grossIncome: "465000",
    operatingExpenses: "195000",
  });

  // Intake & Actions state
  const [dragActive, setDragActive] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<Array<{ name: string; sizeKb: number }>>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [savingDeal, setSavingDeal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [feedback, setFeedback] = useState("");
  const enrichedHandoffRef = useRef<string>("");

  // Automatically enrich Signal handoff with live Census / FEMA / Treasury / SOFR
  useEffect(() => {
    if (!handoffAddress || enrichedHandoffRef.current === handoffAddress) return;
    enrichedHandoffRef.current = handoffAddress;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/screener/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceType: "handoff",
            propertyName: handoffAddress.split(",")[0],
            address: handoffAddress,
            propertyType: handoffType || "Commercial",
            askingPrice: Number.isFinite(handoffPriceRaw) && handoffPriceRaw >= 100_000 ? handoffPriceRaw : 2_500_000,
            units: Number.isFinite(handoffUnitsRaw) && handoffUnitsRaw > 0 ? handoffUnitsRaw : 24,
            fieldNotes: handoffNotes || undefined,
            sourceSignalId: handoffSignalId || undefined,
          }),
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { deal?: ScreenerDeal };
        if (json.deal && !cancelled) {
          setActiveDeal(json.deal);
          setOfferPrice(json.deal.askingPrice);
          setInterestRate(json.deal.defaultInterestRate);
          setExitCap(json.deal.defaultExitCap);
          setHaircut(json.deal.defaultHaircut);
          setFeedback(`Enriched Signal handoff "${json.deal.propertyName}" with live Census/FEMA/Treasury/SOFR data.`);
        }
      } catch {
        // Keep baseline handoff deal cleanly.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handoffAddress, handoffType, handoffPriceRaw, handoffUnitsRaw, handoffNotes, handoffSignalId]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const applyDeal = (deal: ScreenerDeal, notice: string) => {
    setActiveDeal(deal);
    setOfferPrice(deal.askingPrice);
    setInterestRate(deal.defaultInterestRate);
    setExitCap(deal.defaultExitCap);
    setHaircut(deal.defaultHaircut);
    setFeedback(notice);
  };

  const priceMin = Math.max(150_000, Math.round(activeDeal.askingPrice * 0.55));
  const priceMax = Math.round(activeDeal.askingPrice * 1.35);

  const metrics = useMemo(
    () =>
      runWhatIf(
        activeDeal.noiRunRate,
        activeDeal.egiRunRate,
        activeDeal.units,
        { offerPrice, interestRate, exitCap, haircut },
        DEFAULT_DEBT,
      ),
    [activeDeal.noiRunRate, activeDeal.egiRunRate, activeDeal.units, offerPrice, interestRate, exitCap, haircut],
  );

  const bands = useMemo(
    () => priceGuidance(metrics.adjustedNoi, { offerPrice, interestRate, exitCap, haircut }, DEFAULT_DEBT),
    [metrics.adjustedNoi, offerPrice, interestRate, exitCap, haircut],
  );

  const dscrBadge = dscrStatus(metrics.dscr);
  const cocBadge = cocStatus(metrics.cashOnCash);
  const dyBadge = debtYieldStatus(metrics.debtYield);

  const handleVdrFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    setStagedFiles(fileArr.map((f) => ({ name: f.name, sizeKb: Math.max(1, Math.round(f.size / 1024)) })));
    const primary = fileArr[0];
    setAnalyzing(true);
    setFeedback(`Analyzing ${primary.name} via /api/screener/analyze...`);
    try {
      const form = new FormData();
      form.append("file", primary);
      if (activeDeal.fieldNotes) form.append("fieldNotes", activeDeal.fieldNotes);
      if (activeDeal.sourceSignalId) form.append("sourceSignalId", activeDeal.sourceSignalId);

      const res = await fetch("/api/screener/analyze", { method: "POST", body: form });
      const json = (await res.json()) as { deal?: ScreenerDeal; error?: string; pagesExtracted?: number };
      if (!res.ok || !json.deal) {
        setFeedback(json.error || `Could not analyze ${primary.name}.`);
        return;
      }
      applyDeal(
        json.deal,
        `Analyzed ${primary.name} (${json.deal.extractionMethod}; ${json.deal.units} units, SIA NOI ${fmtUsd(json.deal.noiRunRate)}).`,
      );
    } catch {
      setFeedback(`Network error analyzing ${primary.name}.`);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleManualAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnalyzing(true);
    setFeedback("Running public-record enrichment and F21 forensic synthesis...");
    try {
      const res = await fetch("/api/screener/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: "manual",
          propertyName: manualForm.propertyName.trim() || "Manual Commercial Deal",
          address: manualForm.address.trim() || "Omaha, NE",
          propertyType: manualForm.propertyType,
          askingPrice: Number(manualForm.askingPrice),
          units: Number(manualForm.units),
          grossIncome: Number(manualForm.grossIncome),
          operatingExpenses: Number(manualForm.operatingExpenses),
        }),
      });
      const json = (await res.json()) as { deal?: ScreenerDeal; error?: string };
      if (!res.ok || !json.deal) {
        setFeedback(json.error || "Manual analysis failed.");
        return;
      }
      setManualOpen(false);
      applyDeal(
        json.deal,
        `Synthesized "${json.deal.propertyName}" with live Census/FEMA/Treasury/SOFR enrichment.`,
      );
    } catch {
      setFeedback("Network error contacting /api/screener/analyze.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveDeal = async () => {
    setSavingDeal(true);
    try {
      const omPkg = screenerDealToOmPackage(activeDeal, { offerPrice, interestRate, exitCap });
      const res = await fetch("/api/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: activeDeal.id.startsWith("deal-") ? activeDeal.id : undefined,
          title: activeDeal.propertyName,
          address: activeDeal.address,
          assetClass: activeDeal.propertyType,
          units: activeDeal.units,
          askingPrice: activeDeal.askingPrice,
          offerPrice,
          screenerDeal: { ...activeDeal, omPackage: omPkg },
          omPackage: omPkg,
          fieldNotes: activeDeal.fieldNotes,
          sourceSignalId: activeDeal.sourceSignalId,
        }),
      });
      const json = (await res.json()) as { saved?: SavedDealWorkspace; error?: string };
      if (!res.ok || !json.saved) {
        setFeedback(json.error || "Failed to save deal to pipeline.");
        return;
      }
      setSavedDeals((prev) => [json.saved!, ...prev.filter((d) => d.id !== json.saved!.id)]);
      setSelectedSavedId(json.saved.id);
      setActiveDeal(json.saved.screenerDeal);
      setFeedback(`Saved "${json.saved.title}" to SIA Deal Pipeline (${dealsPersistenceMode}).`);
    } catch {
      setFeedback("Network error saving deal.");
    } finally {
      setSavingDeal(false);
    }
  };

  const handleLoadSaved = (id: string) => {
    setSelectedSavedId(id);
    const found = savedDeals.find((d) => d.id === id);
    if (!found) return;
    applyDeal(found.screenerDeal, `Loaded "${found.title}" from SIA Deal Pipeline.`);
    if (found.offerPrice > 0) setOfferPrice(found.offerPrice);
  };

  const handleDeleteSaved = async () => {
    if (!selectedSavedId) return;
    try {
      await fetch(`/api/deals?id=${encodeURIComponent(selectedSavedId)}`, { method: "DELETE" });
      setSavedDeals((prev) => prev.filter((d) => d.id !== selectedSavedId));
      setSelectedSavedId("");
      setFeedback("Deleted saved deal from pipeline.");
    } catch {
      setFeedback("Failed to delete deal.");
    }
  };

  const handleOpenOmStudio = () => {
    const omPackage = screenerDealToOmPackage(activeDeal, { offerPrice, interestRate, exitCap });
    try {
      window.sessionStorage.setItem(ACTIVE_OM_STORAGE_KEY, JSON.stringify(omPackage));
    } catch {
      // Ignore storage errors.
    }
    router.push("/om-generator?source=screener");
  };

  const handleExportXlsx = async () => {
    setExporting(true);
    setFeedback("");
    try {
      const res = await fetch("/api/screener/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deal: activeDeal,
          propertyName: activeDeal.propertyName,
          address: activeDeal.address,
          units: activeDeal.units,
          offerPrice,
          interestRate,
          exitCap,
          haircut,
        }),
      });
      if (!res.ok) {
        setFeedback("Failed to generate 7-tab Excel workbook.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const slug = activeDeal.propertyName.replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 32);
      a.download = `SIA_Screener_7Tab_${slug}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback(`Downloaded 7-tab live-formula .xlsx for "${activeDeal.propertyName}".`);
    } catch {
      setFeedback("Network error while exporting 7-tab .xlsx workbook.");
    } finally {
      setExporting(false);
    }
  };

  const handleCopy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(`${label} copied to clipboard.`);
    } catch {
      setFeedback("Clipboard access blocked by browser; select and copy manually.");
    }
  };

  const handleToggleAudioBrief = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setFeedback("Web Speech synthesis is not supported in this browser. Open the transcript below.");
      setShowTranscript(true);
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      setFeedback("Stopped 60-second audio brief.");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(activeDeal.audioBriefScript);
    utterance.rate = 1.02;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    setFeedback("Playing 60-second Web Speech TTS deal brief.");
    window.speechSynthesis.speak(utterance);
  };

  const resetSliders = () => {
    setOfferPrice(activeDeal.askingPrice);
    setInterestRate(activeDeal.defaultInterestRate);
    setExitCap(activeDeal.defaultExitCap);
    setHaircut(activeDeal.defaultHaircut);
    setFeedback("What-If sliders reset to active deal baseline.");
  };

  return (
    <div className="stack-lg">
      <div role="status" aria-live="polite" className="sr-only">
        {feedback}
      </div>

      {/* Live Data & Active Deal Provenance */}
      <div className="banner banner-info" role="note">
        <div className="row-between">
          <div>
            <strong>ACTIVE DEAL ({activeDeal.sourceLabel}):</strong> {activeDeal.extractionMethod} · Corpus Sync{" "}
            <span className="mono">{provenance.syncedAtUtc}</span>.
          </div>
          <div className="row-wrap">
            <span className={activeDeal.sourceType === "sample" ? "pill pill-warn" : "pill pill-ok"}>
              {activeDeal.sourceType === "sample" ? "TEMPLATE PREVIEW" : `\u2714 LIVE DEAL (${activeDeal.sourceType.toUpperCase()})`}
            </span>
            <span className="pill">
              10Y UST {(activeDeal.enrichment?.macro.ust10yPct ?? macro.ust10yPct).toFixed(2)}% · SOFR{" "}
              {(activeDeal.enrichment?.macro.sofrPct ?? macro.sofrPct).toFixed(2)}%
            </span>
          </div>
        </div>
      </div>

      {activeDeal.fieldNotes ? (
        <div className="card-alt" role="note">
          <strong>Carried Drive-By Field Note:</strong> {activeDeal.fieldNotes}
        </div>
      ) : null}

      {/* Header + Primary Actions */}
      <header className="row-between">
        <div className="stack-sm">
          <h1>Select Intelligence Analytics (SIA) — Forensic Screener</h1>
          <p className="muted" style={{ margin: 0 }}>
            <em>Automated OM, Rent-Roll &amp; PAIO F01–F36-B Deal Underwriting</em>
          </p>
        </div>
        <div className="row-wrap">
          <button type="button" className="btn" onClick={handleToggleAudioBrief}>
            {speaking ? "\u25A0 Stop 60s Audio Brief" : "\u25B6 60s TTS Audio Brief"}
          </button>
          <button type="button" className="btn" disabled={savingDeal} onClick={handleSaveDeal}>
            {savingDeal ? "Saving..." : "Save Deal to Pipeline"}
          </button>
          <button type="button" className="btn" disabled={exporting} onClick={handleExportXlsx}>
            {exporting ? "Building 7-Tab .xlsx..." : "\u21E9 Export 7-Tab .xlsx"}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleOpenOmStudio}>
            Generate Institutional OM &rarr;
          </button>
        </div>
      </header>

      {feedback ? (
        <div className="banner banner-info" role="status">
          {feedback}
        </div>
      ) : null}

      {/* Saved Deals Pipeline Bar */}
      <section className="card-alt row-between" aria-label="Saved Deals Pipeline">
        <div className="row-wrap" style={{ flex: "1 1 320px" }}>
          <label htmlFor="saved-deals-select" className="kpi-label">
            Saved Deals Pipeline ({savedDeals.length}):
          </label>
          <select
            id="saved-deals-select"
            className="input"
            style={{ width: "auto", minWidth: 260 }}
            value={selectedSavedId}
            onChange={(e) => handleLoadSaved(e.target.value)}
          >
            <option value="">-- Select a saved deal to load --</option>
            {savedDeals.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} ({d.units}u · {fmtUsd(d.offerPrice || d.askingPrice)})
              </option>
            ))}
          </select>
          {selectedSavedId ? (
            <button type="button" className="btn btn-sm" onClick={handleDeleteSaved}>
              Delete Saved
            </button>
          ) : null}
        </div>
        <span className="pill">{dealsPersistenceMode}</span>
      </section>

      {/* Multi-Format VDR Intake + Manual Entry + Email-to-Underwrite */}
      <section className="grid-2" aria-labelledby="intake-heading">
        <h2 id="intake-heading" className="sr-only">
          Deal Document Intake
        </h2>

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
            void handleVdrFiles(e.dataTransfer.files);
          }}
        >
          <h3>Multi-Format VDR Dropzone (.pdf, .xlsx, .csv, .txt)</h3>
          <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
            Drop an Offering Memorandum PDF, T12 Excel, Rent Roll CSV, or text memo — runs extraction + live Census,
            FEMA NFHL &amp; Treasury/SOFR enrichment.
          </p>
          <div className="row-wrap" style={{ justifyContent: "center", marginTop: 6 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.xlsx,.csv,.txt,.md"
              className="sr-only"
              id="vdr-file-input"
              onChange={(e) => void handleVdrFiles(e.target.files)}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={analyzing}
              onClick={() => fileInputRef.current?.click()}
            >
              {analyzing ? "Analyzing VDR..." : "Upload VDR (.pdf/.xlsx/.csv)"}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                applyDeal(
                  omPackageToScreenerDeal(bueDealRaw as unknown as OmDealPackage),
                  "Loaded BUE, LLC 4-Property Portfolio (123 Units | $825K SIA Target).",
                )
              }
            >
              Load BUE, LLC (.xlsx)
            </button>
            <button
              type="button"
              className="btn"
              aria-expanded={manualOpen}
              onClick={() => setManualOpen((v) => !v)}
            >
              {manualOpen ? "Hide Manual Entry" : "Manual Deal Entry"}
            </button>
          </div>
          {stagedFiles.length > 0 ? (
            <ul style={{ textAlign: "left", margin: "8px 0 0", paddingLeft: 20, fontSize: "0.86rem" }}>
              {stagedFiles.map((f, idx) => (
                <li key={`${f.name}-${idx}`}>
                  <span className="mono">{f.name}</span> ({f.sizeKb} KB)
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="card stack-sm">
          <div className="row-between">
            <h3>Email-to-Underwrite</h3>
            <span className="pill pill-info">ZERO-LOGIN FORWARD</span>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
            Forward any broker OM blast or VDR attachment straight from your phone. SIA returns a F21 Scorecard and
            7-tab workbook to your verified sender email.
          </p>
          <div className="card-alt row-between">
            <span className="mono" style={{ fontWeight: 700, wordBreak: "break-all" }}>
              {SCREEN_EMAIL}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleCopy("Email-to-Underwrite address", SCREEN_EMAIL)}
            >
              Copy Address
            </button>
          </div>
          {activeDeal.enrichment ? (
            <div className="card-alt stack-sm" style={{ fontSize: "0.85rem" }}>
              <strong>Live Public-Record Enrichment ({activeDeal.enrichment.census.matched ? "Geocoded" : "Checked"}):</strong>
              <div>
                <strong>Census:</strong>{" "}
                {activeDeal.enrichment.census.matched
                  ? `${activeDeal.enrichment.census.matchedAddress} · FIPS ${activeDeal.enrichment.census.countyFips} · Tract ${activeDeal.enrichment.census.tract}`
                  : activeDeal.enrichment.census.note}
              </div>
              <div>
                <strong>FEMA NFHL:</strong> {activeDeal.enrichment.fema.note}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Manual Deal Entry Form */}
      {manualOpen ? (
        <form onSubmit={handleManualAnalyze} className="card stack-md" aria-label="Manual deal underwriting entry">
          <h3>Manual Deal Underwriting Entry</h3>
          <div className="grid-3">
            <div>
              <label htmlFor="m-name" className="kpi-label">
                Property Name
              </label>
              <input
                id="m-name"
                className="input"
                value={manualForm.propertyName}
                onChange={(e) => setManualForm((p) => ({ ...p, propertyName: e.target.value }))}
                placeholder="e.g., West Dodge Retail Plaza"
              />
            </div>
            <div>
              <label htmlFor="m-addr" className="kpi-label">
                Street Address (for Census &amp; FEMA lookup)
              </label>
              <input
                id="m-addr"
                className="input"
                value={manualForm.address}
                onChange={(e) => setManualForm((p) => ({ ...p, address: e.target.value }))}
                placeholder="1200 Dodge St, Omaha, NE"
              />
            </div>
            <div>
              <label htmlFor="m-type" className="kpi-label">
                Asset Class
              </label>
              <select
                id="m-type"
                className="input"
                value={manualForm.propertyType}
                onChange={(e) => setManualForm((p) => ({ ...p, propertyType: e.target.value }))}
              >
                <option value="Multifamily">Multifamily</option>
                <option value="Self-Storage">Self-Storage</option>
                <option value="Industrial">Industrial</option>
                <option value="Retail">Retail</option>
                <option value="Office">Office</option>
              </select>
            </div>
            <div>
              <label htmlFor="m-price" className="kpi-label">
                Asking / Target Price ($)
              </label>
              <input
                id="m-price"
                type="number"
                className="input"
                value={manualForm.askingPrice}
                onChange={(e) => setManualForm((p) => ({ ...p, askingPrice: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="m-units" className="kpi-label">
                Units
              </label>
              <input
                id="m-units"
                type="number"
                className="input"
                value={manualForm.units}
                onChange={(e) => setManualForm((p) => ({ ...p, units: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="m-egi" className="kpi-label">
                Annual Gross Income (EGI $)
              </label>
              <input
                id="m-egi"
                type="number"
                className="input"
                value={manualForm.grossIncome}
                onChange={(e) => setManualForm((p) => ({ ...p, grossIncome: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="m-opex" className="kpi-label">
                Annual Operating Expenses ($)
              </label>
              <input
                id="m-opex"
                type="number"
                className="input"
                value={manualForm.operatingExpenses}
                onChange={(e) => setManualForm((p) => ({ ...p, operatingExpenses: e.target.value }))}
              />
            </div>
          </div>
          <div className="row-wrap">
            <button type="submit" className="btn btn-primary" disabled={analyzing}>
              {analyzing ? "Enriching & Analyzing..." : "Run Forensic Analysis"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Interactive F21 Forensic Scorecard (0-100) */}
      <section className="card stack-md" aria-labelledby="scorecard-heading">
        <div className="row-between">
          <div className="stack-sm">
            <h2 id="scorecard-heading">
              F21 Forensic Scorecard — {activeDeal.propertyName} ({activeDeal.units} units)
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              {activeDeal.address} · {activeDeal.propertyType} · Built {activeDeal.yearBuilt}
            </p>
          </div>
          <div className="row-wrap">
            <span className="pill pill-warn" style={{ fontSize: "0.95rem", padding: "6px 14px" }}>
              &#9650; F21 SCORE: {activeDeal.f21Score} / 100
            </span>
            <span className="pill pill-info">{activeDeal.f21Verdict}</span>
          </div>
        </div>

        <div className="grid-3">
          {activeDeal.scorecard.map((pillar) => (
            <article key={pillar.code} className="card-alt stack-sm">
              <div className="row-between">
                <span className="mono" style={{ fontWeight: 800 }}>
                  {pillar.code} · {pillar.score}/{pillar.maxScore}
                </span>
                <span className={epistemicPillClass(pillar.tag)}>
                  {epistemicGlyph(pillar.tag)} {pillar.tag}
                </span>
              </div>
              <strong>{pillar.label}</strong>
              <p style={{ margin: 0, fontSize: "0.86rem" }}>{pillar.finding}</p>
              <span className="mono muted" style={{ fontSize: "0.8rem" }}>
                {pillar.citation}
              </span>
            </article>
          ))}
        </div>
      </section>

      {/* 4 Thumb-Friendly What-If Sliders + Live Metrics + 3-Band Price Guidance */}
      <section className="card stack-md" aria-labelledby="whatif-heading">
        <div className="row-between">
          <div className="stack-sm">
            <h2 id="whatif-heading">4-Slider What-If Sandbox (Active Deal: {activeDeal.propertyName})</h2>
            <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
              Base NOI {fmtUsd(activeDeal.noiRunRate)} / EGI {fmtUsd(activeDeal.egiRunRate)} ·{" "}
              {Math.round(DEFAULT_DEBT.ltv * 100)}% LTV, {DEFAULT_DEBT.amortYears}-yr amort.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={resetSliders}>
            Reset Sliders
          </button>
        </div>

        <div className="grid-2">
          <div className="slider-group">
            <div className="row-between">
              <label htmlFor="slider-price">
                <strong>1. Offer Price</strong>
              </label>
              <span className="mono" style={{ fontWeight: 800 }}>
                {fmtUsd(offerPrice)} ({fmtUsd(metrics.pricePerUnit)}/unit)
              </span>
            </div>
            <input
              id="slider-price"
              type="range"
              className="sia-slider"
              min={priceMin}
              max={priceMax}
              step={10_000}
              value={offerPrice}
              onChange={(e) => setOfferPrice(Number(e.target.value))}
            />
          </div>

          <div className="slider-group">
            <div className="row-between">
              <label htmlFor="slider-rate">
                <strong>2. Interest Rate</strong>
              </label>
              <span className="mono" style={{ fontWeight: 800 }}>
                {fmtPct(interestRate, 2)}
              </span>
            </div>
            <input
              id="slider-rate"
              type="range"
              className="sia-slider"
              min={0.045}
              max={0.095}
              step={0.00125}
              value={interestRate}
              onChange={(e) => setInterestRate(Number(e.target.value))}
            />
          </div>

          <div className="slider-group">
            <div className="row-between">
              <label htmlFor="slider-cap">
                <strong>3. Exit Cap Rate</strong>
              </label>
              <span className="mono" style={{ fontWeight: 800 }}>
                {fmtPct(exitCap, 2)}
              </span>
            </div>
            <input
              id="slider-cap"
              type="range"
              className="sia-slider"
              min={0.045}
              max={0.105}
              step={0.00125}
              value={exitCap}
              onChange={(e) => setExitCap(Number(e.target.value))}
            />
          </div>

          <div className="slider-group">
            <div className="row-between">
              <label htmlFor="slider-haircut">
                <strong>4. Extra Vacancy / Expense Haircut (% EGI)</strong>
              </label>
              <span className="mono" style={{ fontWeight: 800 }}>
                {fmtPct(haircut, 1)} (Adj. NOI {fmtUsd(metrics.adjustedNoi)})
              </span>
            </div>
            <input
              id="slider-haircut"
              type="range"
              className="sia-slider"
              min={-0.03}
              max={0.1}
              step={0.005}
              value={haircut}
              onChange={(e) => setHaircut(Number(e.target.value))}
            />
          </div>
        </div>

        {/* Live KPI Output Strip */}
        <div className="grid-4" aria-live="polite">
          <div className="card-alt stack-sm">
            <span className="kpi-label">DSCR (Min 1.25x)</span>
            <span className="kpi-value">{fmtX(metrics.dscr)}</span>
            <span className={statusPillClass(dscrBadge.label)}>
              {dscrBadge.glyph} {dscrBadge.label}
            </span>
          </div>

          <div className="card-alt stack-sm">
            <span className="kpi-label">Cash-on-Cash</span>
            <span className="kpi-value">{fmtPct(metrics.cashOnCash, 2)}</span>
            <span className={statusPillClass(cocBadge.label)}>
              {cocBadge.glyph} {cocBadge.label}
            </span>
          </div>

          <div className="card-alt stack-sm">
            <span className="kpi-label">Debt Yield (Min 9.0%)</span>
            <span className="kpi-value">{fmtPct(metrics.debtYield, 2)}</span>
            <span className={statusPillClass(dyBadge.label)}>
              {dyBadge.glyph} {dyBadge.label}
            </span>
          </div>

          <div className="card-alt stack-sm">
            <span className="kpi-label">Entry Cap Rate</span>
            <span className="kpi-value">{fmtPct(metrics.entryCap, 2)}</span>
            <span className="muted" style={{ fontSize: "0.84rem" }}>
              Debt Svc: {fmtUsd(metrics.annualDebtService)}/yr
            </span>
          </div>
        </div>

        {/* 3-Band Price Guidance */}
        <div className="stack-sm">
          <h3>3-Band Price Guidance (Illustrative)</h3>
          <div className="grid-3">
            {bands.map((b) => {
              const delta = b.price - offerPrice;
              return (
                <div key={b.key} className="card-alt stack-sm">
                  <span className="kpi-label">{b.label}</span>
                  <span className="kpi-value">{fmtUsd(b.price)}</span>
                  <div style={{ fontSize: "0.85rem" }}>
                    <span className="pill">
                      {trendGlyph(delta)} {fmtSignedUsd(delta)} vs. slider
                    </span>
                  </div>
                  <span className="muted" style={{ fontSize: "0.82rem" }}>
                    {b.basis}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Semantic Table: P&L Forensic Bridge */}
      <section className="stack-sm" aria-labelledby="bridge-heading">
        <h2 id="bridge-heading">P&amp;L Forensic Bridge ({activeDeal.propertyName})</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>
              Line-by-line epistemic audit separating verified trailing actuals from broker pro forma assumptions
            </caption>
            <thead>
              <tr>
                <th scope="col">Line Item</th>
                <th scope="col" className="num">
                  Verified Actual
                </th>
                <th scope="col" className="num">
                  SIA Run-Rate
                </th>
                <th scope="col" className="num">
                  Broker Pro Forma
                </th>
                <th scope="col" className="num">
                  SIA vs. Broker
                </th>
                <th scope="col">Epistemic Pill &amp; Citation</th>
              </tr>
            </thead>
            <tbody>
              {activeDeal.bridge.map((row) => {
                const diff = row.siaRunRate - row.brokerProForma;
                const isTotal = row.id === "egi" || row.id === "noi";
                return (
                  <tr key={row.id} className={isTotal ? "row-total" : undefined}>
                    <td>
                      <div>{row.lineItem}</div>
                      <div className="muted" style={{ fontSize: "0.82rem", fontWeight: 400 }}>
                        {row.note}
                      </div>
                    </td>
                    <td className="num">
                      {row.verifiedActual === null ? "Not reported" : fmtUsd(row.verifiedActual)}
                    </td>
                    <td className="num">{fmtUsd(row.siaRunRate)}</td>
                    <td className="num">{fmtUsd(row.brokerProForma)}</td>
                    <td className="num">
                      {trendGlyph(diff)} {fmtSignedUsd(diff)}
                    </td>
                    <td>
                      <div className="stack-sm">
                        <span className={epistemicPillClass(row.tag)}>
                          {epistemicGlyph(row.tag)} {row.tag}
                        </span>
                        <span className="mono muted" style={{ fontSize: "0.78rem" }}>
                          {row.citation}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Semantic Table: Rent-Roll Audit */}
      <section className="stack-sm" aria-labelledby="rentroll-heading">
        <h2 id="rentroll-heading">Rent-Roll &amp; Unit-Mix Audit ({activeDeal.propertyName})</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>In-place rents vs. Broker market claim vs. SIA comp rent</caption>
            <thead>
              <tr>
                <th scope="col">Unit Type</th>
                <th scope="col" className="num">
                  Units
                </th>
                <th scope="col" className="num">
                  Avg SF
                </th>
                <th scope="col" className="num">
                  In-Place Rent
                </th>
                <th scope="col" className="num">
                  Broker Market
                </th>
                <th scope="col" className="num">
                  SIA Comp Rent
                </th>
                <th scope="col">Tag &amp; Citation</th>
              </tr>
            </thead>
            <tbody>
              {activeDeal.rentRoll.map((u) => (
                <tr key={u.unitType}>
                  <td>
                    <strong>{u.unitType}</strong>
                  </td>
                  <td className="num">{fmtInt(u.units)}</td>
                  <td className="num">{fmtInt(u.avgSqft)}</td>
                  <td className="num">{fmtUsd(u.inPlaceRent)}</td>
                  <td className="num">{fmtUsd(u.brokerMarketRent)}</td>
                  <td className="num">{fmtUsd(u.siaCompRent)}</td>
                  <td>
                    <span className={epistemicPillClass(u.tag)}>
                      {epistemicGlyph(u.tag)} {u.tag}
                    </span>{" "}
                    <span className="mono muted" style={{ fontSize: "0.78rem" }}>
                      {u.citation}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Human Tacticals */}
      <section className="grid-2" aria-labelledby="tacticals-heading">
        <h2 id="tacticals-heading" className="sr-only">
          Human Tacticals
        </h2>

        <div className="card stack-sm">
          <div className="row-between">
            <h3>Citation-Anchored Broker Reply</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleCopy("Citation-anchored broker reply", activeDeal.brokerReplyDraft)}
            >
              Copy Reply
            </button>
          </div>
          <pre className="copy-block">{activeDeal.brokerReplyDraft}</pre>
        </div>

        <div className="card stack-sm">
          <h3>5-Minute Kill-Switch Phone Questions</h3>
          <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
            Ask these on the first broker call before committing underwriting or tour time.
          </p>
          <ol style={{ margin: 0, paddingLeft: 20 }} className="stack-sm">
            {activeDeal.killSwitchQuestions.map((q) => (
              <li key={q.id} style={{ fontSize: "0.9rem" }}>
                <strong>{q.topic}:</strong> {q.question}
                <div className="muted" style={{ fontSize: "0.82rem" }}>
                  <strong>Red flag:</strong> {q.redFlagAnswer} <span className="mono">{q.citation}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* SIA Corpus Midwest Benchmarks */}
      <section className="stack-sm" aria-labelledby="corpus-heading">
        <div className="row-between">
          <h2 id="corpus-heading">
            SIA Midwest Corpus Benchmarks ({corpus.totalCatalogedProperties} Cataloged Properties)
          </h2>
          <span className="pill pill-ok">&#10004; VERIFIED ANONYMIZED BENCHMARKS</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <caption>
              Anonymized multi-tenant underwriting guardrails &amp; live macro rates ({macro.source})
            </caption>
            <thead>
              <tr>
                <th scope="col">Asset Class</th>
                <th scope="col" className="num">
                  Midwest Cap Rate
                </th>
                <th scope="col" className="num">
                  Mgmt Fee (% EGI)
                </th>
                <th scope="col" className="num">
                  OpEx Floor–Ceiling
                </th>
                <th scope="col">Basis &amp; Tag</th>
              </tr>
            </thead>
            <tbody>
              {corpus.assetBenchmarks.map((b) => (
                <tr key={b.assetClass}>
                  <td style={{ textTransform: "capitalize" }}>
                    <strong>{b.assetClass.replace("-", " ")}</strong>
                  </td>
                  <td className="num">{b.capRatePct.toFixed(2)}%</td>
                  <td className="num">{fmtPct(b.mgmtFeePct, 1)}</td>
                  <td className="num">
                    {fmtPct(b.opexFloorPct, 0)}–{fmtPct(b.opexCeilingPct, 0)}
                  </td>
                  <td>
                    <span className="pill pill-ok">&#10004; {b.epistemicTag}</span>{" "}
                    <span className="muted" style={{ fontSize: "0.84rem" }}>
                      {b.basis}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Readable 60s Audio Brief Transcript toggle */}
      <section className="card stack-sm" aria-labelledby="audio-heading">
        <div className="row-between">
          <h3 id="audio-heading">60-Second Deal Audio Brief (Web Speech TTS)</h3>
          <div className="row-wrap">
            <button type="button" className="btn btn-sm" onClick={handleToggleAudioBrief}>
              {speaking ? "\u25A0 Stop Audio" : "\u25B6 Play 60s Brief"}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={showTranscript}
              onClick={() => setShowTranscript((v) => !v)}
            >
              {showTranscript ? "Hide Transcript" : "Show Transcript"}
            </button>
          </div>
        </div>
        {showTranscript ? <p style={{ margin: 0, fontSize: "0.92rem" }}>{activeDeal.audioBriefScript}</p> : null}
      </section>
    </div>
  );
}
