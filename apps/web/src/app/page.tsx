import React, { Suspense } from "react";
import LandingClient from "@/components/LandingClient";
import { readEntitlement } from "@/lib/workspace-store";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const entitlement = await readEntitlement();
  return (
    <Suspense fallback={<div className="card">Loading Select Intelligence Analytics (SIA)...</div>}>
      <LandingClient entitlement={entitlement} />
    </Suspense>
  );
}
