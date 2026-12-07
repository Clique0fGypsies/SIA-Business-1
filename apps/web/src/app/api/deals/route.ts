import { NextRequest, NextResponse } from "next/server";
import { deleteDealWorkspace, listSavedDeals, saveDealWorkspace } from "@/lib/workspace-store";
import type { SavedDealWorkspace } from "@/lib/screener-types";

export const runtime = "nodejs";

export async function GET() {
  const result = await listSavedDeals();
  return NextResponse.json(result);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Partial<SavedDealWorkspace>;
  if (!body.title || !body.screenerDeal) {
    return NextResponse.json({ error: "Missing deal title or screenerDeal payload." }, { status: 400 });
  }

  const { saved, persistenceMode, sessionCookie } = await saveDealWorkspace({
    id: body.id || "",
    title: body.title,
    address: body.address || body.screenerDeal.address || "",
    assetClass: body.assetClass || body.screenerDeal.propertyType || "Commercial",
    units: Number(body.units ?? body.screenerDeal.units ?? 1),
    askingPrice: Number(body.askingPrice ?? body.screenerDeal.askingPrice ?? 0),
    offerPrice: Number(body.offerPrice ?? body.screenerDeal.askingPrice ?? 0),
    screenerDeal: body.screenerDeal,
    omPackage: body.omPackage ?? body.screenerDeal.omPackage,
    fieldNotes: body.fieldNotes ?? body.screenerDeal.fieldNotes,
    sourceSignalId: body.sourceSignalId ?? body.screenerDeal.sourceSignalId,
    updatedAt: new Date().toISOString(),
  });

  const res = NextResponse.json({ saved, persistenceMode });
  if (sessionCookie) {
    res.cookies.set(sessionCookie.name, sessionCookie.value, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return res;
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing deal id." }, { status: 400 });
  }
  const { deleted } = await deleteDealWorkspace(id);
  return NextResponse.json({ deleted, id });
}
