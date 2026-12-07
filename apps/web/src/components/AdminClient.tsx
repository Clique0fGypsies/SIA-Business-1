"use client";

import React, { useState } from "react";
import { MONTHLY_CHECKS, SAMPLE_REFUNDS, type ConnectorHealth } from "@/lib/sample-data";
import { type AdminWorkspacePayload } from "@/lib/live-data";
import type { EmbargoHours, OpsStatePayload, RefundDecision } from "@/lib/workspace-store";
import { fmtPct, fmtUsd } from "@/lib/format";

function statusPillClass(status: ConnectorHealth["status"]): string {
  if (status === "OK") return "pill pill-ok";
  if (status === "DEGRADED") return "pill pill-warn";
  return "pill pill-bad";
}

function statusGlyph(status: ConnectorHealth["status"]): string {
  if (status === "OK") return "\u2714";
  if (status === "DEGRADED") return "\u25B2";
  return "\u2716";
}

export default function AdminClient({
  data,
  initialOpsState,
}: {
  data: AdminWorkspacePayload;
  initialOpsState: OpsStatePayload;
}) {
  const [opsState, setOpsState] = useState<OpsStatePayload>(initialOpsState);
  const [connectors, setConnectors] = useState<ConnectorHealth[]>(data.connectors);
  const [syncedAtUtc, setSyncedAtUtc] = useState<string>(data.provenance.syncedAtUtc);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [liveNote, setLiveNote] = useState("");

  const { provenance } = data;

  const persistOps = async (payload: Record<string, unknown>, message: string) => {
    setBusyAction("ops");
    try {
      const res = await fetch("/api/ops/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setLiveNote("Failed to save operational state.");
        return;
      }
      const next = (await res.json()) as OpsStatePayload & {
        stripeRefundResult?: { message?: string } | null;
      };
      setOpsState(next);
      setLiveNote(next.stripeRefundResult?.message ? `${message} ${next.stripeRefundResult.message}` : message);
    } catch {
      setLiveNote("Network error updating /api/ops/state.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmbargo = (hours: EmbargoHours) => {
    void persistOps(
      { embargoHours: hours },
      `Principal First-Look embargo persisted at ${hours}h for 85+ signals (${opsState.persistenceMode}).`,
    );
  };

  const handleDecision = (id: string, amountUsd: number, next: RefundDecision) => {
    void persistOps(
      { refundId: id, amountUsd, decision: next },
      `Refund exception ${id} persisted as ${next}.`,
    );
  };

  const toggleCheck = (id: string) => {
    const nextVal = !opsState.monthlyChecklist[id];
    void persistOps(
      { checklistToggleId: id, checklistChecked: nextVal },
      `Checklist item ${id} marked ${nextVal ? "completed" : "open"}.`,
    );
  };

  const handleRunLiveConnectorPoll = async () => {
    setBusyAction("poll");
    setLiveNote("Running live 24h county ArcGIS & SEC EDGAR connector poll...");
    try {
      const res = await fetch("/api/cron/daily-sales-sync?manual=1", { cache: "no-store" });
      if (!res.ok) {
        setLiveNote("Connector poll failed.");
        return;
      }
      const json = (await res.json()) as {
        ranAtUtc?: string;
        uiHealth?: ConnectorHealth[];
        counts?: { dailySales: number; signals: number };
      };
      if (json.uiHealth && json.uiHealth.length > 0) {
        setConnectors((prev) => {
          const byPrefix = new Map(json.uiHealth!.map((h) => [h.id.split(" ")[0], h]));
          const updated = prev.map((row) => byPrefix.get(row.id.split(" ")[0]) ?? row);
          const existingKeys = new Set(updated.map((u) => u.id.split(" ")[0]));
          const added = json.uiHealth!.filter((h) => !existingKeys.has(h.id.split(" ")[0]));
          return [...added, ...updated];
        });
      }
      if (json.ranAtUtc) {
        setSyncedAtUtc(json.ranAtUtc);
        setOpsState((prev) => ({ ...prev, lastManualSyncAt: json.ranAtUtc ?? prev.lastManualSyncAt }));
      }
      setLiveNote(
        `Live connector poll complete (${json.counts?.dailySales ?? 0} sales, ${json.counts?.signals ?? 0} signals fetched).`,
      );
    } catch {
      setLiveNote("Network error polling /api/cron/daily-sales-sync.");
    } finally {
      setBusyAction(null);
    }
  };

  const completedMinutes = MONTHLY_CHECKS.reduce(
    (sum, item) => (opsState.monthlyChecklist[item.id] ? sum + item.minutes : sum),
    0,
  );

  const okCount = connectors.filter((c) => c.status === "OK").length;
  const degradedCount = connectors.filter((c) => c.status === "DEGRADED").length;
  const downCount = connectors.filter((c) => c.status === "DOWN").length;

  return (
    <div className="stack-lg">
      <div role="status" aria-live="polite" className="sr-only">
        {liveNote}
      </div>

      <div className="banner banner-info" role="note">
        <div className="row-between">
          <span>
            <strong>OPS PERSISTENCE ({opsState.persistenceMode} · {provenance.label}):</strong> Last poll{" "}
            <span className="mono">{syncedAtUtc}</span>
            {opsState.lastManualSyncAt ? ` · Manual trigger ${opsState.lastManualSyncAt}` : ""}. Embargo, refund
            decisions, and checklist state persist via <span className="mono">/api/ops/state</span>.
          </span>
          <span className={opsState.persistenceMode === "SUPABASE_LIVE" ? "pill pill-ok" : "pill pill-info"}>
            {opsState.persistenceMode === "SUPABASE_LIVE" ? "\u2714 SUPABASE LIVE" : "\u25C6 SESSION PERSISTED"}
          </span>
        </div>
      </div>

      {liveNote ? (
        <div className="banner banner-info" role="status">
          {liveNote}
        </div>
      ) : null}

      <header className="row-between">
        <div className="stack-sm">
          <h1>SIA Command Center</h1>
          <p className="muted" style={{ margin: 0 }}>
            60-minute/month traffic-light principal ops dashboard · Select Intelligence Analytics (SIA)
          </p>
        </div>
        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busyAction === "poll"}
            onClick={handleRunLiveConnectorPoll}
          >
            {busyAction === "poll" ? "Polling Connectors..." : "\u21BB Run Live 24h Connector Poll Now"}
          </button>
          <span className="pill pill-ok">&#10004; {okCount} OK</span>
          <span className="pill pill-warn">&#9650; {degradedCount} DEGRADED</span>
          <span className="pill pill-bad">&#10006; {downCount} DOWN</span>
        </div>
      </header>

      {/* MRR & Unit Economics Cards */}
      <section aria-labelledby="mrr-heading" className="stack-sm">
        <h2 id="mrr-heading">Revenue &amp; Margin Snapshot (Stripe Telemetry Baseline)</h2>
        <div className="grid-4">
          <div className="card stack-sm">
            <span className="kpi-label">Monthly Recurring Revenue</span>
            <span className="kpi-value">{fmtUsd(14_620)}</span>
            <span className="pill pill-ok">&#9650; +12.4% MoM (baseline)</span>
          </div>
          <div className="card stack-sm">
            <span className="kpi-label">Gross Margin</span>
            <span className="kpi-value">{fmtPct(0.874, 1)}</span>
            <span className="pill pill-ok">&#10004; Target &ge; 82%</span>
          </div>
          <div className="card stack-sm">
            <span className="kpi-label">Active Paid Tenants</span>
            <span className="kpi-value">62</span>
            <span className="muted" style={{ fontSize: "0.85rem" }}>
              28 Bundle · 34 Signal Pro
            </span>
          </div>
          <div className="card stack-sm">
            <span className="kpi-label">Avg Compute / Screen</span>
            <span className="kpi-value">$2.18</span>
            <span className="pill pill-ok">&#10004; Healthy unit margin</span>
          </div>
        </div>
      </section>

      {/* Principal First-Look Embargo Selector */}
      <section className="card stack-md" aria-labelledby="embargo-heading">
        <div className="row-between">
          <div className="stack-sm">
            <h2 id="embargo-heading">Principal First-Look Embargo (85+ Signals)</h2>
            <p className="muted" style={{ margin: 0 }}>
              Persisted in <span className="mono">/api/ops/state</span> and enforced live on <span className="mono">/signal</span>{" "}
              when viewing as Standard Subscriber.
            </p>
          </div>
          <span className="pill pill-info">ACTIVE: {opsState.embargoHours}H EMBARGO</span>
        </div>

        <div className="row-wrap" role="radiogroup" aria-label="Principal First-Look embargo window">
          {([0, 24, 48] as EmbargoHours[]).map((hours) => {
            const selected = opsState.embargoHours === hours;
            return (
              <button
                key={hours}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={busyAction === "ops"}
                className={selected ? "btn btn-primary" : "btn"}
                onClick={() => handleEmbargo(hours)}
              >
                {hours === 0
                  ? "0h — Immediate release to all subscribers"
                  : `${hours}h — Principal First-Look (${hours} hours)`}
              </button>
            );
          })}
        </div>
      </section>

      {/* County Connector Health Traffic Lights */}
      <section className="stack-sm" aria-labelledby="connectors-heading">
        <h2 id="connectors-heading">County &amp; SEC Connector Health Traffic Lights</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>
              Schema-drift circuit breaker status across Midwest beachhead feeds ({provenance.label})
            </caption>
            <thead>
              <tr>
                <th scope="col">Connector</th>
                <th scope="col">Status</th>
                <th scope="col">Last Successful Poll</th>
                <th scope="col" className="num">
                  Rows (24h)
                </th>
                <th scope="col">Circuit Breaker Detail</th>
              </tr>
            </thead>
            <tbody>
              {connectors.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                  </td>
                  <td>
                    <span className={statusPillClass(c.status)}>
                      {statusGlyph(c.status)} {c.status}
                    </span>
                  </td>
                  <td>{c.lastSuccessLabel}</td>
                  <td className="num">{c.rowsLast24h}</td>
                  <td>{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Auto-Refund Exception Queue */}
      <section className="stack-sm" aria-labelledby="refunds-heading">
        <h2 id="refunds-heading">Auto-Refund Exception Queue</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>Customer refund exceptions persisted via /api/ops/state (triggers Stripe refund when payment_intent &amp; key are present)</caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Customer &amp; Product</th>
                <th scope="col" className="num">
                  Amount
                </th>
                <th scope="col">Reason &amp; Auto-Rule</th>
                <th scope="col">Decision</th>
              </tr>
            </thead>
            <tbody>
              {SAMPLE_REFUNDS.map((item) => {
                const rec = opsState.refundDecisions[item.id];
                const state = rec?.decision ?? "PENDING";
                return (
                  <tr key={item.id}>
                    <td className="mono">{item.id}</td>
                    <td>
                      <div>
                        <strong>{item.product}</strong>
                      </div>
                      <div className="muted" style={{ fontSize: "0.84rem" }}>
                        {item.customer}
                      </div>
                    </td>
                    <td className="num">{fmtUsd(item.amountUsd)}</td>
                    <td>
                      <div>{item.reason}</div>
                      <div className="muted" style={{ fontSize: "0.84rem" }}>
                        Rule: {item.autoRule}
                      </div>
                      {rec?.note ? (
                        <div className="muted" style={{ fontSize: "0.82rem", marginTop: 4 }}>
                          {rec.note}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div className="stack-sm">
                        <span
                          className={
                            state === "APPROVED"
                              ? "pill pill-ok"
                              : state === "DENIED"
                                ? "pill pill-bad"
                                : "pill pill-warn"
                          }
                        >
                          {state}
                        </span>
                        <div className="row-wrap">
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyAction === "ops"}
                            onClick={() => handleDecision(item.id, item.amountUsd, "APPROVED")}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyAction === "ops"}
                            onClick={() => handleDecision(item.id, item.amountUsd, "HELD")}
                          >
                            Hold
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyAction === "ops"}
                            onClick={() => handleDecision(item.id, item.amountUsd, "DENIED")}
                          >
                            Deny
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 60-Minute Monthly Principal Checklist */}
      <section className="card stack-md" aria-labelledby="checklist-heading">
        <div className="row-between">
          <h2 id="checklist-heading">60-Minute / Month Principal Ops Checklist</h2>
          <span className="pill pill-info">{completedMinutes} / 60 MIN COMPLETED</span>
        </div>
        <div className="stack-sm">
          {MONTHLY_CHECKS.map((item) => {
            const done = Boolean(opsState.monthlyChecklist[item.id]);
            return (
              <label key={item.id} className="card-alt row-between" style={{ cursor: "pointer", minHeight: 52 }}>
                <span className="row-wrap" style={{ alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={() => toggleCheck(item.id)}
                    style={{ width: 22, height: 22, marginTop: 2 }}
                  />
                  <span>
                    <strong>{item.label}</strong>
                    <span className="muted" style={{ display: "block", fontSize: "0.88rem" }}>
                      {item.detail}
                    </span>
                  </span>
                </span>
                <span className="pill">{item.minutes} min</span>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
