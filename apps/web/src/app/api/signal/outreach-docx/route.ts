import { NextRequest, NextResponse } from "next/server";
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { buildOutreachPack, type OutreachTarget } from "@/lib/outreach";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { target?: OutreachTarget };
    if (!body.target) {
      return NextResponse.json({ error: "Missing outreach target." }, { status: 400 });
    }
    const pack = buildOutreachPack(body.target);
    const lines = pack.directMail.split(/\r?\n/);

    const doc = new Document({
      creator: "Select Intelligence Analytics (SIA)",
      title: pack.subject,
      sections: [
        {
          children: [
            new Paragraph({
              heading: HeadingLevel.HEADING_2,
              spacing: { after: 160 },
              children: [
                new TextRun({
                  text: "SELECT INTELLIGENCE ANALYTICS (SIA) — DIRECT OWNER OUTREACH LETTER",
                  bold: true,
                  color: "0F4C81",
                  size: 22,
                }),
              ],
            }),
            ...lines.map(
              (line) =>
                new Paragraph({
                  spacing: { after: 100 },
                  children: [new TextRun({ text: line, size: 22 })],
                }),
            ),
          ],
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="SIA_Owner_Outreach_${body.target.id}.docx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate outreach letter .docx";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
