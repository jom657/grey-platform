// Display helpers for the client report. Pure, so the report renders the same on server and client.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-11" → "November 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1] ?? month} ${y}`;
}

/** "2026-11" → "November" (the month name alone). */
export function monthName(month: string): string {
  return MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
}

/** The month before "2026-01" → "2025-12". */
export function previousMonth(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function fmtNumber(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function fmtPosition(n: number): string {
  return n.toFixed(1);
}

/** "2026-12-02" or an ISO timestamp → "Dec 2" (UTC). */
export function fmtDay(day: string): string {
  const d = new Date(day.length === 10 ? `${day}T00:00:00Z` : day);
  return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
}

/** Dollars, no cents: 840 → "$840". */
export function fmtMoney(n: number): string {
  return `$${fmtNumber(n)}`;
}

/** The url when it is http(s), else null (a stored javascript: or data: url is shown as text). */
export function safeHref(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** An ISO timestamp → "Nov 20, 2026" (UTC, so server and client agree). */
export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/**
 * A change in words. count: "6 more" / "5 fewer"; percent: "Up 38%" / "Down 5%"; position: "Up 3.1 places"
 * (a lower position number is better). Empty text and null `good` when there is nothing to compare.
 */
export function changeText(value: number, prev: number | null, kind: "count" | "percent" | "position"): { text: string; good: boolean | null } {
  if (prev === null) return { text: "", good: null };
  const none = { text: "No change", good: null };
  if (kind === "count") {
    const d = Math.round(value - prev);
    if (d === 0) return none;
    return d > 0 ? { text: `${fmtNumber(d)} more`, good: true } : { text: `${fmtNumber(-d)} fewer`, good: false };
  }
  if (kind === "percent") {
    if (prev === 0) return { text: "", good: null };
    const pct = Math.round(((value - prev) / prev) * 100);
    if (pct === 0) return none;
    return pct > 0 ? { text: `Up ${pct}%`, good: true } : { text: `Down ${-pct}%`, good: false };
  }
  const d = Math.round((prev - value) * 10) / 10;
  if (d === 0) return none;
  const places = `${Math.abs(d).toFixed(1)} places`;
  return d > 0 ? { text: `Up ${places}`, good: true } : { text: `Down ${places}`, good: false };
}
