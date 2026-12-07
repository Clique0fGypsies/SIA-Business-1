import { NextRequest, NextResponse } from "next/server";
import { buildScreenerWorkbook } from "@/lib/workbook";
import type { ScreenerDeal } from "@/lib/screener-types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      deal?: ScreenerDeal;
      propertyName?: string;
      address?: string;
      units?: number;
      offerPrice?: number;
      interestRate?: number;
      exitCap?: number;
      haircut?: number;
    };

    const deal = body.deal;
    const buffer = await buildScreenerWorkbook({
      deal,
      propertyName: body.propertyName || deal?.propertyName,
      address: body.address || deal?.address,
      units: Number(body.units) > 0 ? Number(body.units) : deal?.units,
      inputs: {
        offerPrice: Number(body.offerPrice) > 0 ? Number(body.offerPrice) : deal?.askingPrice ?? 7_200_000,
        interestRate: Number(body.interestRate) > 0 ? Number(body.interestRate) : deal?.defaultInterestRate ?? 0.0675,
        exitCap: Number(body.exitCap) > 0 ? Number(body.exitCap) : deal?.defaultExitCap ?? 0.065,
        haircut: typeof body.haircut === "number" ? body.haircut : deal?.defaultHaircut ?? 0.02,
      },
    });

    const slug = (body.propertyName || deal?.propertyName || "Deal")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .slice(0, 32);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="SIA_Screener_7Tab_${slug}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate workbook";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
