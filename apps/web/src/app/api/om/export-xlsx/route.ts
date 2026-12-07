import { NextRequest, NextResponse } from "next/server";
import bueDealRaw from "@/data/bue_llc_deal.json";
import { buildOmWorkbookBuffer } from "@/lib/om-exports";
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

    const buffer = await buildOmWorkbookBuffer(deal, gates, audience);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="SIA_OM_Financial_Supplement.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate OM financial supplement";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
