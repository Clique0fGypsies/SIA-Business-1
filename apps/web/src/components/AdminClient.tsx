"use client";

import React, { useState } from "react";
import {
  MONTHLY_CHECKS,
  SAMPLE_REFUNDS,
  type ConnectorHealth,
} from "@/lib/sample-data";
import { type AdminWorkspacePayload } from "@/lib/live-data";
import { fmtPct, fmtUsd } from "@/lib/format";

type EmbargoHours = 0 | 24 | 48;
type RefundDecision = "PENDING" | "APPROVED" | "HELD" | "DENIED";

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

export default function AdminClient({ data }: { data: AdminWorkspacePayload }) {
  const [embargo, setEmbargo] = useState<EmbargoHours>(24);
  const [decisions, setDecisions] = useState<Record<string, RefundDecision>>({});
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [liveNote, setLiveNote] = useState("");

  const handleEmbargo = (hours: EmbargoHours) => {
    setEmbargo(hours);
    setLiveNote(`Principal First-Look embargo updated to ${hours} hours for 85+ signals (local preview state).`);
  };

  const handleDecision = (id: string, next: RefundDecision) => {
    setDecisions((prev) => ({ ...prev, [id]: next }));
    setLiveNote(`Refund exception ${id} marked ${next} (local preview state).`);
  };

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const completedMinutes = MONTHLY_CHECKS.reduce(
    (sum, item) => (checkedIds[item.id] ? sum + item.minutes : sum),
    0,
  );

  const { connectors, provenance, summary } = data;
  const { okCount, degradedCount, downCount } = summary;

  return (
    <div className="stack-lg">
      <div role="status" aria-live="polite" className="sr-only">
        {liveNote}
      </div>

      <div className="banner banner-info" role="note">
        <div className="row-between">
          <span>
            <strong>DATA PROVENANCE ({provenance.label}):</strong> Last sync{" "}
            <span className="mono">{provenance.syncedAtUtc}</span>. {provenance.detail}
          </span>
          <span className={provenance.mode === "SUPABASE_LIVE" ? "pill pill-ok" : "pill pill-info"}>
            {provenance.mode === "SUPABASE_LIVE" ? "\u2714 SUPABASE LIVE" : "\u25C6 SNAPSHOT SYNC"}
          </span>
        </div>
      </div>

      <header className="row-between">
        <div className="stack-sm">
          <h1>SIA Command Center</h1>
          <p className="muted" style={{ margin: 0 }}>
            60-minute/month traffic-light principal ops dashboard · Select Intelligence Analytics (SIA)
          </p>
        </div>
        <div className="row-wrap">
          <span className="pill pill-ok">&#10004; {okCount} OK</span>
          <span className="pill pill-warn">&#9650; {degradedCount} DEGRADED</span>
          <span className="pill pill-bad">&#10006; {downCount} DOWN</span>
        </div>
      </header>

      {/* MRR & Unit Economics Cards (Sample) */}
      <section aria-labelledby="mrr-heading" className="stack-sm">
        <h2 id="mrr-heading">Revenue &amp; Margin Snapshot (Sample)</h2>
        <div className="grid-4">
          <div className="card stack-sm">
            <span className="kpi-label">Sample MRR</span>
            <span className="kpi-value">{fmtUsd(14_620)}</span>
            <span className="pill pill-ok">&#9650; +12.4% MoM (sample)</span>
          </div>
          <div className="card stack-sm">
            <span className="kpi-label">Sample Gross Margin</span>
            <span className="kpi-value">{fmtPct(0.874, 1)}</span>
            <span className="pill pill-ok">&#10004; Target &ge; 82%</span>
          </div>
          <div className="card stack-sm">
            <span className="kpi-label">Active Paid Tenants</span>
            <span className="kpi-value">62</span>
            <span className="muted" style={{ fontSize: "0.85rem" }}>
              28 Bundle · 34 Signal Pro (sample)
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
              Controls how long high-conviction (score &ge; 85) stacked distress signals stay exclusive to the
              Principal workspace before releasing to standard Signal subscribers.
            </p>
          </div>
          <span className="pill pill-info">ACTIVE: {embargo}H EMBARGO</span>
        </div>

        <div className="row-wrap" role="radiogroup" aria-label="Principal First-Look embargo window">
          {([0, 24, 48] as EmbargoHours[]).map((hours) => {
            const selected = embargo === hours;
            return (
              <button
                key={hours}
                type="button"
                role="radio"
                aria-checked={selected}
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
        <h2 id="refunds-heading">Auto-Refund Exception Queue (Sample)</h2>
        <div className="table-wrap">
          <table className="data-table">
            <caption>Customer refund exceptions awaiting policy confirmation or Principal override</caption>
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
                const state = decisions[item.id] ?? "PENDING";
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
                            onClick={() => handleDecision(item.id, "APPROVED")}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleDecision(item.id, "HELD")}
                          >
                            Hold
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleDecision(item.id, "DENIED")}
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
            const done = Boolean(checkedIds[item.id]);
            return (
              <label
                key={item.id}
                className="card-alt row-between"
                style={{ cursor: "pointer", minHeight: 52 }}
              >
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
