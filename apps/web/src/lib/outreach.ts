import { countyName, TRIGGER_LABEL, type CountyId, type TriggerType } from "./sample-data.ts";
import { fmtUsd } from "./format.ts";

export type OutreachTarget = {
  id: string;
  address: string;
  city: string;
  county: CountyId;
  owner: string;
  propertyType: string;
  price: number;
  trigger: TriggerType;
  detail?: string;
};

export type OutreachPack = {
  subject: string;
  directMail: string;
  coldCallScript: string;
};

const TRIGGER_HOOK: Record<TriggerType, { mailAngle: string; callOpener: string }> = {
  RECENT_SALE: {
    mailAngle:
      "I noticed your recent acquisition / recorded transfer in the county records and wanted to introduce myself as a local commercial buyer and operator active in the submarket.",
    callOpener:
      "I saw the recent county transfer on your property and wanted to see if you are holding long-term, looking for comparable off-market assets, or open to discussing portfolio strategy.",
  },
  PERMIT: {
    mailAngle:
      "I saw the recent capital improvement permit filed on the property. Owners investing in roofs, systems, or tenant buildouts often evaluate whether to refinance or capture equity on completion.",
    callOpener:
      "I noticed the capital permit filed on the property and wanted to ask how the project is going — and whether you'd consider an as-is or post-completion offer without brokerage friction.",
  },
  ASSESSMENT_SPIKE: {
    mailAngle:
      "With county reassessments pushing property tax bills sharply higher this cycle, several local owners have been revisiting their hold-versus-sell math.",
    callOpener:
      "County valuations jumped hard in your submarket this cycle — I'm calling local owners to see if the higher tax basis has you open to a quiet, direct offer.",
  },
  TAX_DELINQUENT: {
    mailAngle:
      "I work directly with local commercial owners who want a quiet, flexible closing timeline to resolve carrying-cost pressure without listing publicly.",
    callOpener:
      "I'm reaching out directly — no listing pitch — to see if a fast, confidential as-is purchase would be helpful as you plan next steps for the property.",
  },
  CMBS_MATURITY: {
    mailAngle:
      "With commercial loan maturities coming due into today's rate environment, many owners are weighing a cash-in refinance against a clean, direct sale or recapitalization.",
    callOpener:
      "I saw your current debt is approaching maturity in the next 12 months. Are you planning to refinance in-house, or would you look at a clean direct offer that avoids a cash-in refi?",
  },
};

export function buildOutreachPack(target: OutreachTarget): OutreachPack {
  const hook = TRIGGER_HOOK[target.trigger];
  const county = countyName(target.county);
  const triggerText = TRIGGER_LABEL[target.trigger];

  const subject = `${target.address} (${target.city}) — Direct Inquiry`;

  const directMail = `[SAMPLE TEMPLATE — VERIFY PUBLIC RECORD & DO-NOT-CALL COMPLIANCE BEFORE SENDING]

Date: [Today's Date]
To: ${target.owner}
Property: ${target.address}, ${target.city} (${county})
Asset Class: ${target.propertyType} | Reference Basis: ${fmtUsd(target.price)}
Signal Context: ${triggerText}${target.detail ? ` — ${target.detail}` : ""}

Dear ${target.owner},

${hook.mailAngle}

We are a private commercial real estate principal focused on ${county} and surrounding Midwest markets. If you have any interest in a confidential, direct conversation regarding ${target.address}, we can provide a written indication within 5 business days and close on your timeline with no brokerage fee.

If you are not considering a sale right now, please keep my number on file — I am always happy to share recent verified sales comps for your submarket.

Sincerely,
[Your Name]
[Direct Phone] | [Email]`;

  const coldCallScript = `[SAMPLE COLD-CALL SCRIPT — CHECK DNC / TCPA COMPLIANCE BEFORE DIALING]

1. OPENER (10s):
"Hi, this is [Your Name] calling for the managing member of ${target.owner}. Is this a bad time for 30 seconds about ${target.address} in ${target.city}?"

2. TRIGGER HOOK (15s):
"${hook.callOpener}"

3. QUALIFY (20s):
- "Are you planning to hold through the next 3–5 years, or would you look at a clean off-market number?"
- "If you were to trade it quietly this quarter, what would a deal need to look like to make sense for you?"

4. CLOSE FOR NEXT STEP (10s):
"I don't want to waste your time with a blind guess. If you can email me the current rent roll and T12, I'll turn around a straight, written range within 48 hours — no obligation. What's the best email?"`;

  return { subject, directMail, coldCallScript };
}

/** Haversine distance in statute miles. */
export function distanceMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3958.8;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return lines.join("\r\n");
}
