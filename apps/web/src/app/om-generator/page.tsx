import React, { Suspense } from "react";
import OmGeneratorClient from "@/components/OmGeneratorClient";
import { listSavedDeals } from "@/lib/workspace-store";

export const metadata = {
  title: "Select Intelligence Analytics (SIA) — OM Studio | Institutional Offering Memorandum",
};

export const dynamic = "force-dynamic";

export default async function OmGeneratorPage() {
  const savedDealsRes = await listSavedDeals();
  return (
    <Suspense fallback={<div className="card">Loading SIA OM Studio...</div>}>
      <OmGeneratorClient
        initialSavedDeals={savedDealsRes.deals}
        dealsPersistenceMode={savedDealsRes.persistenceMode}
      />
    </Suspense>
  );
}
