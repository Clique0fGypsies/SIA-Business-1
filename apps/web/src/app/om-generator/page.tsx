import React, { Suspense } from "react";
import OmGeneratorClient from "@/components/OmGeneratorClient";

export const metadata = {
  title: "Select Intelligence Analytics (SIA) — OM Studio | Institutional Offering Memorandum",
};

export default function OmGeneratorPage() {
  return (
    <Suspense fallback={<div className="card">Loading SIA OM Studio...</div>}>
      <OmGeneratorClient />
    </Suspense>
  );
}
