import { NextRequest, NextResponse } from "next/server";
import {
  readOpsState,
  writeOpsState,
  type EmbargoHours,
  type RefundDecision,
} from "@/lib/workspace-store";

export const runtime = "nodejs";

export async function GET() {
  const state = await readOpsState();
  return NextResponse.json(state);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    embargoHours?: unknown;
    refundId?: string;
    decision?: RefundDecision;
    paymentIntentId?: string;
    amountUsd?: number;
    checklistToggleId?: string;
    checklistChecked?: boolean;
    monthlyChecklist?: Record<string, boolean>;
    lastManualSyncAt?: string;
  };

  const patch: Parameters<typeof writeOpsState>[0] = {};

  if (body.embargoHours === 0 || body.embargoHours === 24 || body.embargoHours === 48) {
    patch.embargoHours = body.embargoHours as EmbargoHours;
  }

  let stripeRefundResult: { attempted: boolean; executed: boolean; refundId?: string; message: string } | null = null;

  if (body.refundId && body.decision) {
    const entry: { decision: RefundDecision; note?: string; stripeRefundId?: string; updatedAt: string } = {
      decision: body.decision,
      updatedAt: new Date().toISOString(),
    };

    if (body.decision === "APPROVED") {
      const stripeKey = process.env.STRIPE_SECRET_KEY;
      if (stripeKey && body.paymentIntentId) {
        try {
          const form = new URLSearchParams({ payment_intent: body.paymentIntentId });
          if (typeof body.amountUsd === "number" && body.amountUsd > 0) {
            form.set("amount", String(Math.round(body.amountUsd * 100)));
          }
          const res = await fetch("https://api.stripe.com/v1/refunds", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${stripeKey}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: form.toString(),
          });
          const data = (await res.json()) as { id?: string; error?: { message?: string } };
          if (res.ok && data.id) {
            entry.stripeRefundId = data.id;
            entry.note = `Stripe refund ${data.id} executed.`;
            stripeRefundResult = {
              attempted: true,
              executed: true,
              refundId: data.id,
              message: `Stripe refund ${data.id} executed successfully.`,
            };
          } else {
            entry.note = data.error?.message || "Stripe refund API declined.";
            stripeRefundResult = {
              attempted: true,
              executed: false,
              message: entry.note,
            };
          }
        } catch {
          entry.note = "Network error calling Stripe refund API.";
          stripeRefundResult = { attempted: true, executed: false, message: entry.note };
        }
      } else {
        entry.note = stripeKey
          ? "Approved in SIA ops ledger (no Stripe payment_intent attached to queued item)."
          : "Approved in SIA ops ledger (set STRIPE_SECRET_KEY + payment_intent for live card refund).";
        stripeRefundResult = { attempted: false, executed: false, message: entry.note };
      }
    }

    patch.refundDecisions = { [body.refundId]: entry };
  }

  if (body.monthlyChecklist && typeof body.monthlyChecklist === "object") {
    patch.monthlyChecklist = body.monthlyChecklist;
  } else if (body.checklistToggleId) {
    const current = await readOpsState();
    patch.monthlyChecklist = {
      ...current.monthlyChecklist,
      [body.checklistToggleId]: Boolean(body.checklistChecked),
    };
  }

  if (typeof body.lastManualSyncAt === "string") {
    patch.lastManualSyncAt = body.lastManualSyncAt;
  }

  const { state, setCookieHeader } = await writeOpsState(patch);
  const res = NextResponse.json({ ...state, stripeRefundResult });
  if (setCookieHeader) {
    res.cookies.set(setCookieHeader.name, setCookieHeader.value, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return res;
}
