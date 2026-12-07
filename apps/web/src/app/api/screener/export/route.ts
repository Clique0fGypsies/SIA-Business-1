import { NextRequest, NextResponse } from "next/server";
import { buildScreenerWorkbook } from "@/lib/workbook";
import { SAMPLE_DEAL } from "@/lib/sample-screener";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      propertyName?: string;
      address?: string;
      units?: number;
      offerPrice?: number;
      interestRate?: number;
      exitCap?: number;
      haircut?: number;
    };

    const buffer = await buildScreenerWorkbook({
      propertyName: body.propertyName || SAMPLE_DEAL.propertyName,
      address: body.address || SAMPLE_DEAL.address,
      units: Number(body.units) > 0 ? Number(body.units) : SAMPLE_DEAL.units,
      inputs: {
        offerPrice: Number(body.offerPrice) > 0 ? Number(body.offerPrice) : SAMPLE_DEAL.askingPrice,
        interestRate: Number(body.interestRate) > 0 ? Number(body.interestRate) : SAMPLE_DEAL.defaultInterestRate,
        exitCap: Number(body.exitCap) > 0 ? Number(body.exitCap) : SAMPLE_DEAL.defaultExitCap,
        haircut: typeof body.haircut === "number" ? body.haircut : SAMPLE_DEAL.defaultHaircut,
      },
    });

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="SIA_Forensic_Screener_7Tab_Sample.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate workbook";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
