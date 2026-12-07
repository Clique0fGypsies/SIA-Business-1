"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CITY_CENTERS,
  countyName,
  TRIGGER_GLYPH,
  TRIGGER_LABEL,
  type CountyId,
  type CountySync,
  type FreshnessStatus,
  type SampleSale,
  type SampleSignal,
} from "@/lib/sample-data";
import { type SignalWorkspacePayload } from "@/lib/live-data";
import type { EmbargoHours, FieldNoteEntry } from "@/lib/workspace-store";
import { fmtUsd } from "@/lib/format";
import { buildOutreachPack, distanceMiles, toCsv, type OutreachTarget } from "@/lib/outreach";

type SignalTab = "sales" | "signals" | "tour";
type SignalViewRole = "principal" | "subscriber";

function freshnessPillClass(status: FreshnessStatus): string {
  if (status === "FRESH") return "pill pill-ok";
  if (status === "LAGGING" || status === "DEGRADED") return "pill pill-warn";
  return "pill pill-bad";
}

function freshnessGlyph(status: FreshnessStatus): string {
  if (status === "FRESH") return "\u2714";
  if (status === "LAGGING" || status === "DEGRADED") return "\u25B2";
  return "\u2716";
}

function buildScreenerHref(params: {
  id: string;
  address: string;
  city: string;
  propertyType: string;
  price: number;
  units: number | null;
  fieldNote?: string;
}): string {
  const qs = new URLSearchParams();
  qs.set("signalId", params.id);
  qs.set("address", `${params.address}, ${params.city}`);
  qs.set("propertyType", params.propertyType);
  qs.set("price", String(params.price));
  if (params.units) qs.set("units", String(params.units));
  if (params.fieldNote) qs.set("notes", params.fieldNote);
  return `/screener?${qs.toString()}`;
}

export default function SignalClient({
  data,
  initialEmbargoHours,
  initialFieldNotes,
  notesPersistenceMode,
}: {
  data: SignalWorkspacePayload;
  initialEmbargoHours: EmbargoHours;
  initialFieldNotes: Record<string, FieldNoteEntry>;
  notesPersistenceMode: "SUPABASE_LIVE" | "SESSION_PERSISTED";
}) {
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get("tab");
  const [tab, setTab] = useState<SignalTab>(
    initialTabParam === "signals" || initialTabParam === "tour" ? initialTabParam : "sales",
  );
  const [countyFilter, setCountyFilter] = useState<CountyId | "ALL">("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");

  // Live synced state (initialized from SSR snapshot / Supabase)
  const [sales, setSales] = useState<SampleSale[]>(data.sales);
  const [signals, setSignals] = useState<SampleSignal[]>(data.signals);
  const [counties, setCounties] = useState<CountySync[]>(data.counties);
  const [syncedAtUtc, setSyncedAtUtc] = useState<string>(data.provenance.syncedAtUtc);
  const [syncing, setSyncing] = useState(false);

  // Embargo & role view
  const [embargoHours, setEmbargoHours] = useState<EmbargoHours>(initialEmbargoHours);
  const [viewRole, setViewRole] = useState<SignalViewRole>("principal");

  // Drive-By / Tour Mode state
  const [anchorCityId, setAnchorCityId] = useState<string>(CITY_CENTERS[0].id);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string>("Using city center anchor");
  const [radiusMiles, setRadiusMiles] = useState<number>(25);

  // Persisted Field Notes
  const [fieldNotes, setFieldNotes] = useState<Record<string, FieldNoteEntry>>(initialFieldNotes);
  const [noteTarget, setNoteTarget] = useState<{ id: string; address: string; label: string } | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  // Owner Outreach Pack modal state
  const [outreachTarget, setOutreachTarget] = useState<OutreachTarget | null>(null);
  const [copiedMsg, setCopiedMsg] = useState("");
  const [downloadingDocx, setDownloadingDocx] = useState(false);

  // ARIA live region
  const [liveStatus, setLiveStatus] = useState("");

  const { provenance, macro } = data;

  const filteredSales = useMemo(() => {
    return sales.filter((s) => {
      if (countyFilter !== "ALL" && s.county !== countyFilter) return false;
      if (typeFilter !== "ALL" && s.propertyType !== typeFilter) return false;
      return true;
    });
  }, [sales, countyFilter, typeFilter]);

  const filteredSignals = useMemo(() => {
    return signals
      .filter((g) => {
        if (countyFilter !== "ALL" && g.county !== countyFilter) return false;
        if (typeFilter !== "ALL" && g.propertyType !== typeFilter) return false;
        return true;
      })
      .sort((a, b) => b.score - a.score);
  }, [signals, countyFilter, typeFilter]);

  const activeAnchor = useMemo(() => {
    if (gpsCoords) return gpsCoords;
    const city = CITY_CENTERS.find((c) => c.id === anchorCityId) ?? CITY_CENTERS[0];
    return { lat: city.lat, lng: city.lng };
  }, [gpsCoords, anchorCityId]);

  const tourStops = useMemo(() => {
    const combined = [
      ...signals.map((g) => ({
        id: g.id,
        kind: `SIGNAL ${g.score}/100`,
        address: g.address,
        city: g.city,
        county: g.county,
        lat: g.lat,
        lng: g.lng,
        propertyType: g.propertyType,
        price: g.referencePrice,
        units: g.units,
        owner: g.owner,
        trigger: g.triggers[0],
        summary: g.detail,
        score: g.score,
      })),
      ...sales.map((s) => ({
        id: s.id,
        kind: "24H SALE",
        address: s.address,
        city: s.city,
        county: s.county,
        lat: s.lat,
        lng: s.lng,
        propertyType: s.propertyType,
        price: s.price,
        units: s.units,
        owner: s.buyer,
        trigger: s.trigger,
        summary: `Recorded ${s.recordedDate} · Buyer: ${s.buyer}`,
        score: 0,
      })),
    ];

    return combined
      .map((item) => ({
        ...item,
        miles: distanceMiles(activeAnchor.lat, activeAnchor.lng, item.lat, item.lng),
      }))
      .filter((item) => item.miles <= radiusMiles)
      .sort((a, b) => a.miles - b.miles);
  }, [signals, sales, activeAnchor, radiusMiles]);

  const handleSyncLiveFeeds = async () => {
    setSyncing(true);
    setLiveStatus("Polling live county ArcGIS REST and SEC EDGAR feeds...");
    try {
      const [syncRes, opsRes] = await Promise.all([
        fetch("/api/cron/daily-sales-sync?manual=1", { cache: "no-store" }),
        fetch("/api/ops/state", { cache: "no-store" }),
      ]);
      if (opsRes.ok) {
        const opsJson = (await opsRes.json()) as { embargoHours?: EmbargoHours };
        if (opsJson.embargoHours === 0 || opsJson.embargoHours === 24 || opsJson.embargoHours === 48) {
          setEmbargoHours(opsJson.embargoHours);
        }
      }
      if (!syncRes.ok) {
        setLiveStatus("Live feed sync returned an error.");
        return;
      }
      const json = (await syncRes.json()) as {
        ranAtUtc?: string;
        uiSales?: SampleSale[];
        uiSignals?: SampleSignal[];
        uiCounties?: CountySync[];
        counts?: { dailySales: number; signals: number };
      };

      if (json.uiSales && json.uiSales.length > 0) {
        setSales((prev) => {
          const seen = new Set(json.uiSales!.map((s) => s.id));
          return [...json.uiSales!, ...prev.filter((p) => !seen.has(p.id))];
        });
      }
      if (json.uiSignals && json.uiSignals.length > 0) {
        setSignals((prev) => {
          const seen = new Set(json.uiSignals!.map((s) => s.id));
          return [...json.uiSignals!, ...prev.filter((p) => !seen.has(p.id))];
        });
      }
      if (json.uiCounties && json.uiCounties.length > 0) {
        setCounties((prev) => {
          const byId = new Map(json.uiCounties!.map((c) => [c.id, c]));
          return prev.map((c) => byId.get(c.id) ?? c);
        });
      }
      if (json.ranAtUtc) setSyncedAtUtc(json.ranAtUtc);
      setLiveStatus(
        `Live feed sync complete: ${json.counts?.dailySales ?? 0} sales and ${json.counts?.signals ?? 0} signals refreshed.`,
      );
    } catch {
      setLiveStatus("Network error polling live feeds.");
    } finally {
      setSyncing(false);
    }
  };

  const handleUseGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatus("Geolocation unavailable in this browser; using city center anchor.");
      return;
    }
    setGpsStatus("Requesting GPS fix...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsStatus(`Live GPS lock (${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)})`);
        setLiveStatus("GPS location acquired for Drive-By Tour Mode.");
      },
      () => {
        setGpsStatus("GPS permission declined or timed out; using selected city center.");
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleExportCsv = () => {
    const isSignals = tab === "signals";
    const csv = isSignals
      ? toCsv(
          ["ID", "Address", "City", "County", "Type", "Score", "Triggers", "ReferencePrice", "Owner", "Embargo"],
          filteredSignals.map((g) => {
            const gated = viewRole === "subscriber" && embargoHours > 0 && g.score >= 85;
            return [
              g.id,
              gated ? "EMBARGOED (First-Look Active)" : g.address,
              g.city,
              countyName(g.county),
              g.propertyType,
              g.score,
              g.triggers.map((t) => TRIGGER_LABEL[t]).join("; "),
              g.referencePrice,
              gated ? "EMBARGOED" : g.owner,
              gated ? `${embargoHours}h Embargo` : "Released",
            ];
          }),
        )
      : toCsv(
          ["ID", "Address", "City", "County", "Type", "Units", "SqFt", "SaleDate", "RecordedDate", "Price", "Buyer", "Seller"],
          filteredSales.map((s) => [
            s.id,
            s.address,
            s.city,
            countyName(s.county),
            s.propertyType,
            s.units ?? "",
            s.sqft ?? "",
            s.saleDate,
            s.recordedDate,
            s.price,
            s.buyer,
            s.seller,
          ]),
        );

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = isSignals ? "sia_signal_distress_feed.csv" : "sia_signal_24h_sales_feed.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setLiveStatus(`Exported ${isSignals ? filteredSignals.length : filteredSales.length} rows to CSV.`);
  };

  const saveFieldNote = async () => {
    if (!noteTarget) return;
    setSavingNote(true);
    try {
      const res = await fetch("/api/field-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetKey: noteTarget.id,
          address: noteTarget.address,
          note: noteDraft.trim(),
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { notes?: Record<string, FieldNoteEntry> };
        if (json.notes) setFieldNotes(json.notes);
      }
      setLiveStatus(`Persisted field note for ${noteTarget.label}.`);
      setNoteTarget(null);
    } catch {
      setLiveStatus("Failed to save field note.");
    } finally {
      setSavingNote(false);
    }
  };

  const handleDownloadOutreachDocx = async () => {
    if (!outreachTarget) return;
    setDownloadingDocx(true);
    try {
      const res = await fetch("/api/signal/outreach-docx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: outreachTarget }),
      });
      if (!res.ok) {
        setCopiedMsg("Failed to build direct-mail .docx letter.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `SIA_Owner_Outreach_${outreachTarget.id}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setCopiedMsg("Downloaded Direct-Mail Letter (.docx).");
      setLiveStatus("Downloaded Direct-Mail Letter .docx.");
    } catch {
      setCopiedMsg("Network error generating .docx outreach letter.");
    } finally {
      setDownloadingDocx(false);
    }
  };

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copied to clipboard.`);
      setLiveStatus(`${label} copied to clipboard.`);
    } catch {
      setCopiedMsg("Clipboard blocked by browser; select and copy manually.");
    }
  };

  const outreachPack = outreachTarget ? buildOutreachPack(outreachTarget) : null;

  return (
    <div className="stack-lg">
      <div role="status" aria-live="polite" className="sr-only">
        {liveStatus}
      </div>

      {/* Live Data Provenance + Embargo State Banner */}
      <div className="banner banner-info" role="note">
        <div className="row-between">
          <div>
            <strong>DATA PROVENANCE — {provenance.label}:</strong> Synced{" "}
            <span className="mono">{syncedAtUtc}</span>. {provenance.detail}
          </div>
          <div className="row-wrap">
            <span className={provenance.mode === "SUPABASE_LIVE" ? "pill pill-ok" : "pill pill-info"}>
              {provenance.mode === "SUPABASE_LIVE" ? "\u2714 SUPABASE LIVE" : "\u25C6 SNAPSHOT SYNC"}
            </span>
            <span className="pill">
              10Y UST {macro.ust10yPct.toFixed(2)}% · SOFR {macro.sofrPct.toFixed(2)}%
            </span>
            <span className="pill pill-info">
              EMBARGO: {embargoHours}H · NOTES: {notesPersistenceMode}
            </span>
          </div>
        </div>
      </div>

      {liveStatus ? (
        <div className="banner banner-info" role="status">
          {liveStatus}
        </div>
      ) : null}

      {/* Product Header */}
      <header className="row-between">
        <div className="stack-sm">
          <h1>Select Intelligence Analytics (SIA) — Signal</h1>
          <p className="muted" style={{ margin: 0 }}>
            <em>24-Hour CRE Sale Records, Distress, Permit &amp; Debt-Maturity Intelligence</em>
          </p>
        </div>
        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-primary"
            disabled={syncing}
            onClick={handleSyncLiveFeeds}
          >
            {syncing ? "Syncing County & SEC Feeds..." : "\u21BB Sync Live Feeds Now"}
          </button>
          <button type="button" className="btn" onClick={handleExportCsv}>
            &#8681; 1-Click CSV Export
          </button>
          <Link href="/screener" className="btn">
            Open Forensic Screener &rarr;
          </Link>
        </div>
      </header>

      {/* Principal First-Look vs. Subscriber View Toggle */}
      <section className="card-alt row-between" aria-label="Principal First-Look Embargo view switch">
        <div>
          <strong>Principal First-Look Embargo ({embargoHours}h for 85+ Signals):</strong>{" "}
          <span className="muted" style={{ fontSize: "0.88rem" }}>
            {viewRole === "principal"
              ? "Viewing as Principal — 85+ stacked distress signals unlock immediately."
              : embargoHours > 0
                ? `Viewing as Standard Subscriber — 85+ signals are gated during the ${embargoHours}h First-Look window.`
                : "Viewing as Standard Subscriber — 0h embargo active (all signals released)."}
          </span>
        </div>
        <div className="row-wrap" role="radiogroup" aria-label="Signal view role">
          <button
            type="button"
            role="radio"
            aria-checked={viewRole === "principal"}
            className={viewRole === "principal" ? "btn btn-primary btn-sm" : "btn btn-sm"}
            onClick={() => {
              setViewRole("principal");
              setLiveStatus("Switched to Principal First-Look view.");
            }}
          >
            Principal View
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={viewRole === "subscriber"}
            className={viewRole === "subscriber" ? "btn btn-primary btn-sm" : "btn btn-sm"}
            onClick={() => {
              setViewRole("subscriber");
              setLiveStatus(`Switched to Subscriber view (${embargoHours}h embargo applied to 85+ signals).`);
            }}
          >
            Subscriber View
          </button>
        </div>
      </section>

      {/* County Sync Freshness & Recording-Lag Transparency */}
      <section aria-labelledby="freshness-heading" className="stack-sm">
        <div className="row-between">
          <h2 id="freshness-heading">County 24h Poll Freshness &amp; Upstream Recording Lag</h2>
          <span className="muted" style={{ fontSize: "0.85rem" }}>
            Transparent poll age + county deed-to-publication lag
          </span>
        </div>
        <div className="grid-3">
          {counties.map((c) => (
            <div key={c.id} className="card-alt stack-sm">
              <div className="row-between">
                <strong>
                  {c.name} <span className="muted">({c.market})</span>
                </strong>
                <span className={freshnessPillClass(c.status)}>
                  {freshnessGlyph(c.status)} {c.status}
                </span>
              </div>
              <div style={{ fontSize: "0.84rem" }}>
                <div>
                  <strong>Last 24h poll:</strong> {c.lastPollLabel}
                </div>
                <div>
                  <strong>Upstream recording lag:</strong> {c.recordingLagDays}
                </div>
                <div className="muted">{c.note}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Tabs + Filters */}
      <section className="stack-md" aria-label="SIA Signal workspace">
        <div className="row-between">
          <div className="tablist" role="tablist" aria-label="SIA Signal views">
            <button
              type="button"
              role="tab"
              id="tab-sales"
              aria-selected={tab === "sales"}
              aria-controls="panel-sales"
              className="tab-btn"
              onClick={() => setTab("sales")}
            >
              24h Daily Recorded Sales ({filteredSales.length})
            </button>
            <button
              type="button"
              role="tab"
              id="tab-signals"
              aria-selected={tab === "signals"}
              aria-controls="panel-signals"
              className="tab-btn"
              onClick={() => setTab("signals")}
            >
              Stacked Distress &amp; Debt-Maturity ({filteredSignals.length})
            </button>
            <button
              type="button"
              role="tab"
              id="tab-tour"
              aria-selected={tab === "tour"}
              aria-controls="panel-tour"
              className="tab-btn"
              onClick={() => setTab("tour")}
            >
              Drive-By / Tour Mode ({tourStops.length})
            </button>
          </div>

          {tab !== "tour" ? (
            <div className="row-wrap">
              <div>
                <label htmlFor="county-filter" className="sr-only">
                  Filter by county
                </label>
                <select
                  id="county-filter"
                  className="input"
                  style={{ width: "auto" }}
                  value={countyFilter}
                  onChange={(e) => setCountyFilter(e.target.value as CountyId | "ALL")}
                >
                  <option value="ALL">All Beachhead Counties</option>
                  {counties.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="type-filter" className="sr-only">
                  Filter by property type
                </label>
                <select
                  id="type-filter"
                  className="input"
                  style={{ width: "auto" }}
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="ALL">All Asset Classes</option>
                  <option value="Multifamily">Multifamily</option>
                  <option value="Industrial">Industrial</option>
                  <option value="Retail">Retail</option>
                  <option value="Office">Office</option>
                  <option value="Self-Storage">Self-Storage</option>
                </select>
              </div>
            </div>
          ) : null}
        </div>

        {/* TAB 1: 24h Daily Recorded Sales */}
        {tab === "sales" ? (
          <div id="panel-sales" role="tabpanel" aria-labelledby="tab-sales" className="table-wrap">
            <table className="data-table">
              <caption>24-Hour Daily Recorded Commercial Sales ({provenance.label})</caption>
              <thead>
                <tr>
                  <th scope="col">Property &amp; County</th>
                  <th scope="col">Asset Class</th>
                  <th scope="col">Sale / Recorded</th>
                  <th scope="col" className="num">
                    Recorded Price
                  </th>
                  <th scope="col">Buyer / Seller</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredSales.map((s) => {
                  const savedNote = fieldNotes[s.id]?.note;
                  return (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.address}</strong>
                        <div className="muted" style={{ fontSize: "0.84rem" }}>
                          {s.city} · {countyName(s.county)}
                        </div>
                        {savedNote ? (
                          <div className="pill pill-info" style={{ marginTop: 4 }}>
                            Note: {savedNote.slice(0, 48)}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div>{s.propertyType}</div>
                        <div className="muted" style={{ fontSize: "0.82rem" }}>
                          {s.units ? `${s.units} units` : s.sqft ? `${s.sqft.toLocaleString()} SF` : "—"}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: "0.84rem" }}>
                        <div>Sale: {s.saleDate}</div>
                        <div className="muted">Rec: {s.recordedDate}</div>
                      </td>
                      <td className="num">
                        <strong>{fmtUsd(s.price)}</strong>
                      </td>
                      <td style={{ fontSize: "0.86rem" }}>
                        <div>
                          <strong>Buyer:</strong> {s.buyer}
                        </div>
                        <div className="muted">
                          <strong>Seller:</strong> {s.seller}
                        </div>
                      </td>
                      <td>
                        <div className="row-wrap">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setCopiedMsg("");
                              setOutreachTarget({
                                id: s.id,
                                address: s.address,
                                city: s.city,
                                county: s.county,
                                owner: s.buyer,
                                propertyType: s.propertyType,
                                price: s.price,
                                trigger: s.trigger,
                              });
                            }}
                          >
                            Owner Outreach Pack
                          </button>
                          <Link
                            href={buildScreenerHref({
                              id: s.id,
                              address: s.address,
                              city: s.city,
                              propertyType: s.propertyType,
                              price: s.price,
                              units: s.units,
                              fieldNote: savedNote,
                            })}
                            className="btn btn-primary btn-sm"
                          >
                            Screen This Deal &rarr;
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* TAB 2: Stacked Distress & Debt-Maturity Signals */}
        {tab === "signals" ? (
          <div id="panel-signals" role="tabpanel" aria-labelledby="tab-signals" className="table-wrap">
            <table className="data-table">
              <caption>Stacked Distress, Permit, Reassessment &amp; CMBS Maturity Signals ({provenance.label})</caption>
              <thead>
                <tr>
                  <th scope="col">Score &amp; Embargo</th>
                  <th scope="col">Property &amp; Owner</th>
                  <th scope="col">Stacked Triggers</th>
                  <th scope="col">Signal Detail</th>
                  <th scope="col" className="num">
                    Ref. Basis
                  </th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredSignals.map((g) => {
                  const isHigh = g.score >= 85;
                  const isEmbargoedForSubscriber = viewRole === "subscriber" && embargoHours > 0 && isHigh;
                  const savedNote = fieldNotes[g.id]?.note;
                  return (
                    <tr key={g.id}>
                      <td>
                        <div className="stack-sm">
                          <span className={isHigh ? "pill pill-bad" : g.score >= 70 ? "pill pill-warn" : "pill pill-info"}>
                            {isHigh ? "\u25B2 HIGH" : g.score >= 70 ? "\u25C6 MED" : "\u25CF WATCH"} {g.score}/100
                          </span>
                          {isHigh && embargoHours > 0 ? (
                            <span className={isEmbargoedForSubscriber ? "pill pill-warn" : "pill pill-ok"}>
                              {isEmbargoedForSubscriber
                                ? `\u23F3 EMBARGOED (${embargoHours}H)`
                                : `\u2714 FIRST-LOOK EXCLUSIVE`}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {isEmbargoedForSubscriber ? (
                          <div>
                            <strong>Parcel Redacted During {embargoHours}h First-Look Window</strong>
                            <div className="muted" style={{ fontSize: "0.84rem" }}>
                              {countyName(g.county)} · {g.propertyType}
                            </div>
                          </div>
                        ) : (
                          <>
                            <strong>{g.address}</strong>
                            <div className="muted" style={{ fontSize: "0.84rem" }}>
                              {g.city} · {countyName(g.county)} · {g.propertyType}
                            </div>
                            <div style={{ fontSize: "0.84rem" }}>Owner: {g.owner}</div>
                            {savedNote ? (
                              <div className="pill pill-info" style={{ marginTop: 4 }}>
                                Note: {savedNote.slice(0, 48)}
                              </div>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td>
                        <div className="row-wrap">
                          {g.triggers.map((t) => (
                            <span key={t} className="pill">
                              {TRIGGER_GLYPH[t]} {TRIGGER_LABEL[t]}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td style={{ fontSize: "0.88rem", maxWidth: 320 }}>
                        {isEmbargoedForSubscriber
                          ? `High-conviction signal (score ${g.score}) is held for Principal First-Look (${embargoHours}h embargo).`
                          : g.detail}
                      </td>
                      <td className="num">
                        <strong>{fmtUsd(g.referencePrice)}</strong>
                      </td>
                      <td>
                        {isEmbargoedForSubscriber ? (
                          <span className="pill pill-warn">Unlocks after {embargoHours}h</span>
                        ) : (
                          <div className="row-wrap">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setCopiedMsg("");
                                setOutreachTarget({
                                  id: g.id,
                                  address: g.address,
                                  city: g.city,
                                  county: g.county,
                                  owner: g.owner,
                                  propertyType: g.propertyType,
                                  price: g.referencePrice,
                                  trigger: g.triggers[0],
                                  detail: g.detail,
                                });
                              }}
                            >
                              Owner Outreach Pack
                            </button>
                            <Link
                              href={buildScreenerHref({
                                id: g.id,
                                address: g.address,
                                city: g.city,
                                propertyType: g.propertyType,
                                price: g.referencePrice,
                                units: g.units,
                                fieldNote: savedNote,
                              })}
                              className="btn btn-primary btn-sm"
                            >
                              Screen This Deal &rarr;
                            </Link>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* TAB 3: Drive-By / Tour Mode */}
        {tab === "tour" ? (
          <div id="panel-tour" role="tabpanel" aria-labelledby="tab-tour" className="stack-md">
            <div className="card stack-md">
              <div className="row-between">
                <div>
                  <h3>Drive-By / Tour Mode (Field Ergonomics)</h3>
                  <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
                    Field notes persist via <span className="mono">/api/field-notes</span> ({notesPersistenceMode}) and
                    carry directly into Forensic Screener.
                  </p>
                </div>
                <span className="pill pill-info">{gpsStatus}</span>
              </div>

              <div className="grid-3">
                <div>
                  <label htmlFor="tour-city" className="kpi-label" style={{ display: "block", marginBottom: 4 }}>
                    Anchor City (fallback)
                  </label>
                  <select
                    id="tour-city"
                    className="input"
                    value={anchorCityId}
                    onChange={(e) => {
                      setGpsCoords(null);
                      setAnchorCityId(e.target.value);
                      setGpsStatus("Using city center anchor");
                    }}
                  >
                    {CITY_CENTERS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="tour-radius" className="kpi-label" style={{ display: "block", marginBottom: 4 }}>
                    GPS Distance Filter: {radiusMiles} miles
                  </label>
                  <input
                    id="tour-radius"
                    type="range"
                    min={5}
                    max={150}
                    step={5}
                    className="sia-slider"
                    value={radiusMiles}
                    onChange={(e) => setRadiusMiles(Number(e.target.value))}
                  />
                </div>

                <div style={{ display: "flex", alignItems: "flex-end" }}>
                  <button type="button" className="btn btn-primary" style={{ width: "100%" }} onClick={handleUseGps}>
                    &#9678; Use My Live GPS
                  </button>
                </div>
              </div>
            </div>

            {tourStops.length === 0 ? (
              <div className="card">
                No properties within {radiusMiles} miles of the selected anchor. Increase the distance slider or switch
                city anchor.
              </div>
            ) : (
              <div className="grid-2">
                {tourStops.map((stop) => {
                  const gated = viewRole === "subscriber" && embargoHours > 0 && stop.score >= 85;
                  const savedNote = fieldNotes[stop.id]?.note;
                  const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${stop.lat},${stop.lng}`;
                  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`;
                  return (
                    <article key={stop.id} className="card stack-sm">
                      <div className="row-between">
                        <span className="pill pill-info">{stop.kind}</span>
                        <span className="pill">{stop.miles.toFixed(1)} mi away</span>
                      </div>
                      <h3>{gated ? `Embargoed Stop (${countyName(stop.county)})` : `${stop.address}, ${stop.city}`}</h3>
                      <div className="muted" style={{ fontSize: "0.88rem" }}>
                        {stop.propertyType} · Ref: {fmtUsd(stop.price)} · {gated ? `${embargoHours}h First-Look active` : stop.summary}
                      </div>
                      {savedNote ? (
                        <div className="card-alt" style={{ fontSize: "0.86rem" }}>
                          <strong>Persisted Field Note:</strong> {savedNote}
                        </div>
                      ) : null}
                      {!gated ? (
                        <div className="row-wrap" style={{ marginTop: 6 }}>
                          <a href={streetViewUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
                            1-Tap Street View &nearr;
                          </a>
                          <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
                            1-Tap Directions &nearr;
                          </a>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setNoteTarget({
                                id: stop.id,
                                address: `${stop.address}, ${stop.city}`,
                                label: `${stop.address}, ${stop.city}`,
                              });
                              setNoteDraft(fieldNotes[stop.id]?.note ?? "");
                            }}
                          >
                            {savedNote ? "Edit Field Note" : "Add Field Note"}
                          </button>
                          <Link
                            href={buildScreenerHref({
                              id: stop.id,
                              address: stop.address,
                              city: stop.city,
                              propertyType: stop.propertyType,
                              price: stop.price,
                              units: stop.units,
                              fieldNote: savedNote,
                            })}
                            className="btn btn-primary btn-sm"
                          >
                            Screen &rarr;
                          </Link>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* Owner Outreach Pack Modal */}
      {outreachTarget && outreachPack ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="outreach-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOutreachTarget(null);
          }}
        >
          <div className="modal-panel stack-md">
            <div className="row-between">
              <div>
                <h2 id="outreach-modal-title">Owner Outreach Pack</h2>
                <div className="muted" style={{ fontSize: "0.88rem" }}>
                  Tailored to trigger: <strong>{TRIGGER_LABEL[outreachTarget.trigger]}</strong> ·{" "}
                  {outreachTarget.address}
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setOutreachTarget(null)}>
                Close
              </button>
            </div>

            {copiedMsg ? (
              <div role="status" aria-live="polite" className="banner banner-info">
                {copiedMsg}
              </div>
            ) : null}

            <div className="stack-sm">
              <div className="row-between">
                <h3>Direct-Mail Letter</h3>
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={downloadingDocx}
                    onClick={handleDownloadOutreachDocx}
                  >
                    {downloadingDocx ? "Building .docx..." : "\u21E9 Download Direct Mail Letter (.docx)"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => copyText("Direct-mail letter", outreachPack.directMail)}
                  >
                    Copy Letter
                  </button>
                </div>
              </div>
              <pre className="copy-block">{outreachPack.directMail}</pre>
            </div>

            <div className="stack-sm">
              <div className="row-between">
                <h3>Cold-Call Script</h3>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => copyText("Cold-call script", outreachPack.coldCallScript)}
                >
                  Copy Script
                </button>
              </div>
              <pre className="copy-block">{outreachPack.coldCallScript}</pre>
            </div>
          </div>
        </div>
      ) : null}

      {/* Field Note Drawer / Modal */}
      {noteTarget ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="note-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNoteTarget(null);
          }}
        >
          <div className="modal-panel stack-md" style={{ maxWidth: 520 }}>
            <div className="row-between">
              <h2 id="note-modal-title">Field Note — {noteTarget.label}</h2>
              <button type="button" className="btn btn-sm" onClick={() => setNoteTarget(null)}>
                Cancel
              </button>
            </div>
            <div>
              <label htmlFor="field-note-textarea" className="kpi-label" style={{ display: "block", marginBottom: 6 }}>
                Roof, parking, deferred maintenance, occupancy &amp; submarket notes (persisted via /api/field-notes)
              </label>
              <textarea
                id="field-note-textarea"
                rows={5}
                className="input"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="e.g., New shingle roof visible, parking lot needs sealcoat, 2 vacant storefronts across the street..."
              />
            </div>
            <div className="row-between">
              <button type="button" className="btn" onClick={() => setNoteDraft("")}>
                Clear
              </button>
              <button type="button" className="btn btn-primary" disabled={savingNote} onClick={saveFieldNote}>
                {savingNote ? "Saving..." : "Save Field Note"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
