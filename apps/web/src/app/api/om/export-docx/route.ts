import { NextRequest, NextResponse } from "next/server";
import bueDealRaw from "@/data/bue_llc_deal.json";
import { buildOmDocxBuffer } from "@/lib/om-exports";
import type { OmAudienceMode, OmDealPackage, OmGateSettings } from "@/lib/om-types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      deal?: OmDealPackage;
      gates?: Partial<OmGateSettings>;
      audience?: OmAudienceMode;
    };

    const deal = body.deal ?? (bueDealRaw as unknown as OmDealPackage);
    const gates: OmGateSettings = {
      redactTenantPii: body.gates?.redactTenantPii ?? true,
      reconcileLoanPayoff: body.gates?.reconcileLoanPayoff ?? true,
      blindTeaser: body.gates?.blindTeaser ?? false,
    };
    const audience: OmAudienceMode =
      body.audience === "sell_side" || body.audience === "lender_debt" ? body.audience : "lp_raise";

    const buffer = await buildOmDocxBuffer(deal, gates, audience);
    const filename = gates.blindTeaser
      ? "SIA_PreNDA_Blind_Offering_Memorandum.docx"
      : "SIA_Institutional_Offering_Memorandum.docx";

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate Word .docx OM";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
