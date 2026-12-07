"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import bueDealRaw from "@/data/bue_llc_deal.json";
import { SAMPLE_DEAL, type EpistemicTag } from "@/lib/sample-screener";
import { type ScreenerWorkspacePayload } from "@/lib/live-data";
import { parseSiaCsvText, parseSiaWorkbookBuffer } from "@/lib/om-parser";
import type { OmDealPackage } from "@/lib/om-types";
import { ACTIVE_OM_STORAGE_KEY } from "@/components/OmGeneratorClient";
import {
  cocStatus,
  debtYieldStatus,
  DEFAULT_DEBT,
  dscrStatus,
  priceGuidance,
  runWhatIf,
} from "@/lib/underwriting";
import {
  fmtInt,
  fmtPct,
  fmtSignedUsd,
  fmtUsd,
  fmtX,
  trendGlyph,
} from "@/lib/format";

const SCREEN_EMAIL =
  process.env.NEXT_PUBLIC_SCREEN_EMAIL || "screen@your-sia-domain.example";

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

export default function ScreenerClient({ liveData }: { liveData: ScreenerWorkspacePayload }) {
  const { provenance, macro, corpus } = liveData;
  const searchParams = useSearchParams();
  const router = useRouter();

  // Pre-fill from /signal "Screen This Deal ->" handoff if present
  const handoffAddress = searchParams.get("address");
  const handoffType = searchParams.get("propertyType");
  const handoffPriceRaw = Number(searchParams.get("price"));
  const handoffUnitsRaw = Number(searchParams.get("units"));

  const [parsedDeal, setParsedDeal] = useState<OmDealPackage | null>(null);

  const dealAddress = parsedDeal?.market || handoffAddress || SAMPLE_DEAL.address;
  const dealPropertyName =
    parsedDeal?.title || (handoffAddress ? handoffAddress.split(",")[0] : SAMPLE_DEAL.propertyName);
  const dealType = parsedDeal ? "Self-Storage / Commercial (Live Parsed)" : handoffType || SAMPLE_DEAL.propertyType;
  const dealUnits =
    parsedDeal?.totalUnits || (Number.isFinite(handoffUnitsRaw) && handoffUnitsRaw > 0 ? handoffUnitsRaw : SAMPLE_DEAL.units);
  const initialPrice =
    parsedDeal?.siaTargetPrice ||
    (Number.isFinite(handoffPriceRaw) && handoffPriceRaw >= 500_000 ? handoffPriceRaw : SAMPLE_DEAL.askingPrice);
  const baseNoi = parsedDeal
    ? parsedDeal.facilities.reduce((a, f) => a + f.siaYr1Noi, 0) || SAMPLE_DEAL.noiRunRate
    : SAMPLE_DEAL.noiRunRate;
  const baseEgi = parsedDeal?.dcfYears[1]?.egi || SAMPLE_DEAL.egiRunRate;

  // 4 Thumb-Friendly What-If Sliders
  const [offerPrice, setOfferPrice] = useState<number>(initialPrice);
  const [interestRate, setInterestRate] = useState<number>(SAMPLE_DEAL.defaultInterestRate);
  const [exitCap, setExitCap] = useState<number>(SAMPLE_DEAL.defaultExitCap);
  const [haircut, setHaircut] = useState<number>(SAMPLE_DEAL.defaultHaircut);

  // Messy-VDR Dropzone state
  const [dragActive, setDragActive] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<Array<{ name: string; sizeKb: number }>>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Export, Copy & TTS state
  const [exporting, setExporting] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const priceMin = Math.max(250_000, Math.round(initialPrice * 0.55));
  const priceMax = Math.round(initialPrice * 1.35);

  const metrics = useMemo(
    () =>
      runWhatIf(
        baseNoi,
        baseEgi,
        dealUnits,
        { offerPrice, interestRate, exitCap, haircut },
        DEFAULT_DEBT,
      ),
    [baseNoi, baseEgi, dealUnits, offerPrice, interestRate, exitCap, haircut],
  );

  const bands = useMemo(
    () => priceGuidance(metrics.adjustedNoi, { offerPrice, interestRate, exitCap, haircut }, DEFAULT_DEBT),
    [metrics.adjustedNoi, offerPrice, interestRate, exitCap, haircut],
  );

  const dscrBadge = dscrStatus(metrics.dscr);
  const cocBadge = cocStatus(metrics.cashOnCash);
  const dyBadge = debtYieldStatus(metrics.debtYield);

  const applyParsedOmDeal = (om: OmDealPackage, notice: string) => {
    setParsedDeal(om);
    setOfferPrice(om.siaTargetPrice);
    setInterestRate(om.interestRate);
    setExitCap(om.exitCap);
    setHaircut(0);
    try {
      window.sessionStorage.setItem(ACTIVE_OM_STORAGE_KEY, JSON.stringify(om));
    } catch {
      // Ignore storage write errors.
    }
    setFeedback(notice);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    const added = fileArr.map((f) => ({
      name: f.name,
      sizeKb: Math.max(1, Math.round(f.size / 1024)),
    }));
    setStagedFiles((prev) => [...prev, ...added]);

    // Attempt live parse on the first .xlsx or .csv file
    const structured = fileArr.find((f) => {
      const n = f.name.toLowerCase();
      return n.endsWith(".xlsx") || n.endsWith(".csv");
    });
    if (structured) {
      try {
        if (structured.name.toLowerCase().endsWith(".csv")) {
          const text = await structured.text();
          const om = parseSiaCsvText(text, structured.name);
          applyParsedOmDeal(
            om,
            `Parsed ${structured.name} live (${om.totalUnits} units, basis ${fmtUsd(om.siaTargetPrice)}). Ready for OM Studio.`,
          );
          return;
        } else {
          const buf = await structured.arrayBuffer();
          const om = await parseSiaWorkbookBuffer(buf, `Screener Upload: ${structured.name}`);
          applyParsedOmDeal(
            om,
            `Parsed ${structured.name} live (${om.totalUnits} units, ${om.facilities.length} facilities, Year 10 payoff reconciled). Ready for OM Studio.`,
          );
          return;
        }
      } catch (err) {
        setFeedback(
          `Staged ${added.length} file(s), but could not parse ${structured.name}: ${err instanceof Error ? err.message : "unknown error"}`,
        );
        return;
      }
    }
    setFeedback(`Staged ${added.length} VDR file(s) locally. Drop an .xlsx or .csv for instant live parsing.`);
  };

  const handleOpenOmStudio = () => {
    const targetDeal = parsedDeal ?? (bueDealRaw as unknown as OmDealPackage);
    try {
      window.sessionStorage.setItem(ACTIVE_OM_STORAGE_KEY, JSON.stringify(targetDeal));
    } catch {
      // Ignore storage write errors.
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
          propertyName: dealPropertyName,
          address: dealAddress,
          units: dealUnits,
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
      a.download = "SIA_Forensic_Screener_7Tab_Sample.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback("Downloaded 7-tab live-formula .xlsx workbook (sample data).");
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
    const utterance = new SpeechSynthesisUtterance(SAMPLE_DEAL.audioBriefScript);
    utterance.rate = 1.02;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    setFeedback("Playing 60-second Web Speech TTS deal brief.");
    window.speechSynthesis.speak(utterance);
  };

  const resetSliders = () => {
    setOfferPrice(initialPrice);
    setInterestRate(SAMPLE_DEAL.defaultInterestRate);
    setExitCap(SAMPLE_DEAL.defaultExitCap);
    setHaircut(SAMPLE_DEAL.defaultHaircut);
    setFeedback("What-If sliders reset to baseline.");
  };

  return (
    <div className="stack-lg">
      {/* Live region for slider, copy, export & TTS status */}
      <div role="status" aria-live="polite" className="sr-only">
        {feedback}
      </div>

      {/* Live Data Provenance Banner */}
      <div className="banner banner-info" role="note">
        <div className="row-between">
          <div>
            <strong>DATA PROVENANCE — {provenance.label}:</strong> Synced{" "}
            <span className="mono">{provenance.syncedAtUtc}</span>. {provenance.detail}
          </div>
          <div className="row-wrap">
            <span className={provenance.mode === "SUPABASE_LIVE" ? "pill pill-ok" : "pill pill-info"}>
              {provenance.mode === "SUPABASE_LIVE" ? "\u2714 SUPABASE LIVE" : "\u25C6 SNAPSHOT SYNC"}
            </span>
            <span className="pill">
              10Y UST {macro.ust10yPct.toFixed(2)}% · 5Y UST {macro.ust5yPct.toFixed(2)}% · SOFR {macro.sofrPct.toFixed(2)}%
            </span>
          </div>
        </div>
      </div>

      {handoffAddress ? (
        <div className="banner banner-info" role="status">
          <strong>Pre-filled from SIA Signal:</strong> {dealAddress} ({dealType}, ref basis {fmtUsd(initialPrice)}).
          Underwriting line items below still use the sample OM template until you upload this property&apos;s VDR.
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
          <button
            type="button"
            className="btn"
            disabled={exporting}
            onClick={handleExportXlsx}
          >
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

      {/* Messy-VDR Dropzone + Email-to-Underwrite */}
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
            addFiles(e.dataTransfer.files);
          }}
        >
          <h3>Messy-VDR Drag-and-Drop Dropzone</h3>
          <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
            Drop an Offering Memorandum PDF, T12 Excel, Rent Roll CSV, or full broker ZIP — no reformatting needed.
          </p>
          <div className="row-wrap" style={{ justifyContent: "center", marginTop: 6 }}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.xlsx,.xls,.csv,.zip"
              className="sr-only"
              id="vdr-file-input"
              onChange={(e) => addFiles(e.target.files)}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => fileInputRef.current?.click()}
            >
              Choose VDR / .xlsx / .csv
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                applyParsedOmDeal(
                  bueDealRaw as unknown as OmDealPackage,
                  "Loaded staged BUE, LLC 4-Property Self-Storage Portfolio (123 Units | $825K SIA Target).",
                )
              }
            >
              Load BUE, LLC (.xlsx)
            </button>
            <button type="button" className="btn btn-primary" onClick={handleOpenOmStudio}>
              Generate Institutional OM &rarr;
            </button>
            {stagedFiles.length > 0 ? (
              <button type="button" className="btn" onClick={() => setStagedFiles([])}>
                Clear Staged ({stagedFiles.length})
              </button>
            ) : null}
          </div>
          {stagedFiles.length > 0 ? (
            <ul style={{ textAlign: "left", margin: "8px 0 0", paddingLeft: 20, fontSize: "0.86rem" }}>
              {stagedFiles.map((f, idx) => (
                <li key={`${f.name}-${idx}`}>
                  <span className="mono">{f.name}</span> ({f.sizeKb} KB) — staged locally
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
          <p className="muted" style={{ margin: 0, fontSize: "0.84rem" }}>
            Tip: Put <strong>QUICK</strong> or <strong>DEEP</strong> in the subject line to route between $69 Quick
            Screen and $199 Full Deep Dive.
          </p>
        </div>
      </section>

      {/* Interactive F21 Forensic Scorecard (0-100) */}
      <section className="card stack-md" aria-labelledby="scorecard-heading">
        <div className="row-between">
          <div className="stack-sm">
            <h2 id="scorecard-heading">
              F21 Forensic Scorecard — {dealPropertyName} ({dealUnits} units · SAMPLE)
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              {dealAddress} · {dealType} · Built {SAMPLE_DEAL.yearBuilt}
            </p>
          </div>
          <div className="row-wrap">
            <span className="pill pill-warn" style={{ fontSize: "0.95rem", padding: "6px 14px" }}>
              &#9650; F21 SCORE: {SAMPLE_DEAL.f21Score} / 100
            </span>
            <span className="pill pill-info">{SAMPLE_DEAL.f21Verdict}</span>
          </div>
        </div>

        <div className="grid-3">
          {SAMPLE_DEAL.scorecard.map((pillar) => (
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
            <h2 id="whatif-heading">4-Slider What-If Sandbox (Live In-Browser Recalculation)</h2>
            <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
              Assumes {Math.round(DEFAULT_DEBT.ltv * 100)}% LTV, {DEFAULT_DEBT.amortYears}-yr amort,{" "}
              {Math.round(DEFAULT_DEBT.closingCostPct * 100)}% closing costs. Drag any slider to stress DSCR,
              Cash-on-Cash, Debt Yield, and 3-band Price Guidance.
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
              step={25_000}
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
              max={0.095}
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
        <h2 id="bridge-heading">P&amp;L Forensic Bridge: Verified Actuals vs. SIA Run-Rate vs. Broker Pro Forma</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>
              Line-by-line epistemic audit separating verified trailing actuals from broker pro forma assumptions (SAMPLE DATA)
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
              {SAMPLE_DEAL.bridge.map((row) => {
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
        <h2 id="rentroll-heading">Rent-Roll &amp; Unit-Mix Audit (Sample)</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>In-place rents vs. Broker market claim vs. SIA comp rent (SAMPLE DATA)</caption>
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
              {SAMPLE_DEAL.rentRoll.map((u) => (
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

      {/* Human Tacticals: Citation-Anchored Broker Reply + 5-Min Kill-Switch Questions + Audio Transcript */}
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
              onClick={() => handleCopy("Citation-anchored broker reply", SAMPLE_DEAL.brokerReplyDraft)}
            >
              Copy Reply
            </button>
          </div>
          <pre className="copy-block">{SAMPLE_DEAL.brokerReplyDraft}</pre>
        </div>

        <div className="card stack-sm">
          <h3>5-Minute Kill-Switch Phone Questions</h3>
          <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
            Ask these on the first broker call before committing underwriting or tour time.
          </p>
          <ol style={{ margin: 0, paddingLeft: 20 }} className="stack-sm">
            {SAMPLE_DEAL.killSwitchQuestions.map((q) => (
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

      {/* SIA Corpus Midwest Underwriting Benchmarks (Real Anonymized Phase 1 Seed) */}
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
        {showTranscript ? <p style={{ margin: 0, fontSize: "0.92rem" }}>{SAMPLE_DEAL.audioBriefScript}</p> : null}
      </section>
    </div>
  );
}
