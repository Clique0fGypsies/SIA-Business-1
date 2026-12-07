import { NextRequest, NextResponse } from "next/server";
import { readFieldNotes, writeFieldNote } from "@/lib/workspace-store";

export const runtime = "nodejs";

export async function GET() {
  const data = await readFieldNotes();
  return NextResponse.json(data);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    targetKey?: string;
    address?: string;
    note?: string;
  };
  if (!body.targetKey) {
    return NextResponse.json({ error: "Missing targetKey." }, { status: 400 });
  }

  const result = await writeFieldNote({
    targetKey: body.targetKey,
    address: body.address || "",
    note: body.note ?? "",
  });

  const res = NextResponse.json({
    notes: result.notes,
    persistenceMode: result.persistenceMode,
  });
  res.cookies.set(result.cookieName, result.cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
