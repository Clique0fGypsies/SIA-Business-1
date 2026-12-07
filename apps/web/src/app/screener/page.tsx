import React, { Suspense } from "react";
import ScreenerClient from "@/components/ScreenerClient";
import { loadScreenerWorkspaceData } from "@/lib/live-data";

export const metadata = {
  title: "Select Intelligence Analytics (SIA) — Forensic Screener | PAIO F01-F36-B",
};

export const dynamic = "force-dynamic";

export default async function ScreenerPage() {
  const liveData = await loadScreenerWorkspaceData();
  return (
    <Suspense fallback={<div className="card">Loading SIA Forensic Screener...</div>}>
      <ScreenerClient liveData={liveData} />
    </Suspense>
  );
}
