import React, { Suspense } from "react";
import ScreenerClient from "@/components/ScreenerClient";
import { loadScreenerWorkspaceData } from "@/lib/live-data";
import { listSavedDeals } from "@/lib/workspace-store";

export const metadata = {
  title: "Select Intelligence Analytics (SIA) — Forensic Screener | PAIO F01-F36-B",
};

export const dynamic = "force-dynamic";

export default async function ScreenerPage() {
  const [liveData, savedDealsRes] = await Promise.all([loadScreenerWorkspaceData(), listSavedDeals()]);
  return (
    <Suspense fallback={<div className="card">Loading SIA Forensic Screener...</div>}>
      <ScreenerClient
        liveData={liveData}
        initialSavedDeals={savedDealsRes.deals}
        dealsPersistenceMode={savedDealsRes.persistenceMode}
      />
    </Suspense>
  );
}
