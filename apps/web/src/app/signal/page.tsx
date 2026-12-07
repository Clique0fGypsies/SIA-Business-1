import React, { Suspense } from "react";
import SignalClient from "@/components/SignalClient";
import { loadSignalWorkspaceData } from "@/lib/live-data";

export const metadata = {
  title: "Select Intelligence Analytics (SIA) — Signal | 24-Hour CRE Sale Records & Distress",
};

export const dynamic = "force-dynamic";

export default async function SignalPage() {
  const data = await loadSignalWorkspaceData();
  return (
    <Suspense fallback={<div className="card">Loading SIA Signal workspace...</div>}>
      <SignalClient data={data} />
    </Suspense>
  );
}
