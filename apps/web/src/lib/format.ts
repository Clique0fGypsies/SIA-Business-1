const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const int0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function fmtUsd(n: number): string {
  return usd0.format(Math.round(n));
}

/** Signed currency with an explicit +/- prefix so direction is never conveyed by colour alone. */
export function fmtSignedUsd(n: number): string {
  if (Math.round(n) === 0) return "$0";
  const sign = n > 0 ? "+" : "\u2212";
  return `${sign}${usd0.format(Math.abs(Math.round(n)))}`;
}

export function fmtUsdCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(0)}K`;
  return `$${int0.format(n)}`;
}

export function fmtPct(n: number, digits = 2): string {
  return `${(n * 100).toFixed(digits)}%`;
}

export function fmtSignedPct(n: number, digits = 1): string {
  const v = n * 100;
  if (Math.abs(v) < 0.05) return "0.0%";
  return `${v > 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(digits)}%`;
}

export function fmtX(n: number): string {
  return `${n.toFixed(2)}x`;
}

/** Up/down glyph for a delta. Neutral gets a flat glyph. */
export function trendGlyph(n: number): string {
  if (n > 0) return "\u25B2";
  if (n < 0) return "\u25BC";
  return "\u25AC";
}

export function trendWord(n: number): string {
  if (n > 0) return "up";
  if (n < 0) return "down";
  return "flat";
}

export function fmtInt(n: number): string {
  return int0.format(n);
}
