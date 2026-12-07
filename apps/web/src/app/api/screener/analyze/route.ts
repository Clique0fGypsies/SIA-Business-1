import { NextRequest, NextResponse } from "next/server";
import { extractText } from "unpdf";
import { parseSiaCsvText, parseSiaWorkbookBuffer } from "@/lib/om-parser";
import {
  buildScreenerDealFromFinancials,
  deterministicExtractFromPages,
  enrichPublicRecords,
  extractWithGeminiIfConfigured,
  omPackageToScreenerDeal,
} from "@/lib/screener-engine";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      const addressHint = String(form.get("address") ?? "").trim();
      const propertyTypeHint = String(form.get("propertyType") ?? "").trim();
      const fieldNotes = String(form.get("fieldNotes") ?? "").trim();
      const sourceSignalId = String(form.get("sourceSignalId") ?? "").trim();

      if (!(file instanceof File)) {
        return NextResponse.json({ error: "No VDR file supplied in formData('file')." }, { status: 400 });
      }

      const lower = file.name.toLowerCase();
      const arrayBuf = await file.arrayBuffer();

      if (lower.endsWith(".xlsx")) {
        const om = await parseSiaWorkbookBuffer(arrayBuf, `Screener Upload: ${file.name}`);
        const enrichment = await enrichPublicRecords(addressHint || om.market, propertyTypeHint || "Self-Storage");
        const deal = omPackageToScreenerDeal(om, enrichment);
        if (fieldNotes) deal.fieldNotes = fieldNotes;
        if (sourceSignalId) deal.sourceSignalId = sourceSignalId;
        return NextResponse.json({ deal });
      }

      if (lower.endsWith(".csv")) {
        const text = Buffer.from(arrayBuf).toString("utf8");
        const om = parseSiaCsvText(text, file.name);
        const enrichment = await enrichPublicRecords(addressHint || om.market, propertyTypeHint || "Commercial");
        const deal = omPackageToScreenerDeal(om, enrichment);
        deal.sourceType = "csv";
        if (fieldNotes) deal.fieldNotes = fieldNotes;
        if (sourceSignalId) deal.sourceSignalId = sourceSignalId;
        return NextResponse.json({ deal });
      }

      let pages: string[] = [];
      if (lower.endsWith(".pdf")) {
        const extracted = await extractText(new Uint8Array(arrayBuf), { mergePages: false });
        pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? "")];
      } else if (lower.endsWith(".txt") || lower.endsWith(".md")) {
        const rawText = Buffer.from(arrayBuf).toString("utf8");
        pages = [rawText];
      } else {
        return NextResponse.json(
          { error: "Unsupported file format. Upload .pdf, .xlsx, .csv, .txt, or .md." },
          { status: 400 },
        );
      }

      const deterministic = deterministicExtractFromPages(pages, file.name, {
        address: addressHint || undefined,
        propertyType: propertyTypeHint || undefined,
      });
      const gemini = await extractWithGeminiIfConfigured(pages, file.name);
      const merged = {
        ...deterministic,
        ...(gemini ?? {}),
        propertyName: gemini?.propertyName || deterministic.propertyName,
        address: addressHint || gemini?.address || deterministic.address,
        propertyType: propertyTypeHint || gemini?.propertyType || deterministic.propertyType,
        units: gemini?.units || deterministic.units,
        askingPrice: gemini?.askingPrice || deterministic.askingPrice,
        grossIncome: gemini?.grossIncome || deterministic.grossIncome,
        operatingExpenses: gemini?.operatingExpenses ?? deterministic.operatingExpenses,
        brokerProFormaNoi: gemini?.brokerProFormaNoi || deterministic.brokerProFormaNoi,
        extractionMethod: gemini?.extractionMethod || deterministic.extractionMethod,
        citationPrefix: gemini?.citationPrefix || deterministic.citationPrefix,
      };

      const enrichment = await enrichPublicRecords(merged.address, merged.propertyType);
      const deal = buildScreenerDealFromFinancials({
        ...merged,
        enrichment,
        fieldNotes: fieldNotes || undefined,
        sourceSignalId: sourceSignalId || undefined,
      });

      return NextResponse.json({ deal, pagesExtracted: pages.length });
    }

    // JSON manual deal entry or /signal handoff enrichment
    const body = (await req.json().catch(() => ({}))) as {
      propertyName?: string;
      address?: string;
      propertyType?: string;
      units?: number;
      yearBuilt?: number;
      askingPrice?: number;
      grossIncome?: number;
      operatingExpenses?: number;
      fieldNotes?: string;
      sourceSignalId?: string;
      sourceType?: "manual" | "handoff";
    };

    const address = (body.address || "Omaha, NE").trim();
    const propertyType = (body.propertyType || "Multifamily").trim();
    const askingPrice = Number(body.askingPrice) > 0 ? Number(body.askingPrice) : 2_500_000;
    const units = Number(body.units) > 0 ? Number(body.units) : 24;
    const grossIncome = Number(body.grossIncome) > 0 ? Number(body.grossIncome) : Math.round(askingPrice * 0.145);
    const operatingExpenses =
      typeof body.operatingExpenses === "number" && body.operatingExpenses >= 0
        ? body.operatingExpenses
        : Math.round(grossIncome * 0.42);

    const enrichment = await enrichPublicRecords(address, propertyType);
    const deal = buildScreenerDealFromFinancials({
      sourceType: body.sourceType === "handoff" ? "handoff" : "manual",
      sourceLabel:
        body.sourceType === "handoff"
          ? `SIA Signal Handoff (${address})`
          : `Manual Underwriting (${body.propertyName || address})`,
      extractionMethod: "Live Manual Input + Public-Record Enrichment",
      propertyName: body.propertyName?.trim() || address.split(",")[0] || "Subject Commercial Property",
      address,
      propertyType,
      units,
      yearBuilt: body.yearBuilt,
      askingPrice,
      grossIncome,
      operatingExpenses,
      citationPrefix: body.sourceType === "handoff" ? "[SIA Signal Record]" : "[Manual Input]",
      enrichment,
      fieldNotes: body.fieldNotes,
      sourceSignalId: body.sourceSignalId,
    });

    return NextResponse.json({ deal });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to analyze VDR deal.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
