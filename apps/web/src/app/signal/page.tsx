import React, { Suspense } from "react";
import SignalClient from "@/components/SignalClient";
import { loadSignalWorkspaceData } from "@/lib/live-data";
import { readFieldNotes, readOpsState } from "@/lib/workspace-store";

export const metadata = {
  title: "Select Intelligence Analytics (SIA) — Signal | 24-Hour CRE Sale Records & Distress",
};

export const dynamic = "force-dynamic";

export default async function SignalPage() {
  const [data, opsState, fieldNotesData] = await Promise.all([
    loadSignalWorkspaceData(),
    readOpsState(),
    readFieldNotes(),
  ]);
  return (
    <Suspense fallback={<div className="card">Loading SIA Signal workspace...</div>}>
      <SignalClient
        data={data}
        initialEmbargoHours={opsState.embargoHours}
        initialFieldNotes={fieldNotesData.notes}
        notesPersistenceMode={fieldNotesData.persistenceMode}
      />
    </Suspense>
  );
}
