const MESSAGE = "Reporting day must be a whole number from 1 to 31";

/** Day of the month a client's report goes out: integers 1-31. Empty is null; anything else throws. */
export function parseReportDay(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string") {
    const t = v.trim();
    if (t === "") return null;
    if (!/^\d+$/.test(t)) throw new Error(MESSAGE);
    n = Number(t);
  } else throw new Error(MESSAGE);
  if (!Number.isInteger(n) || n < 1 || n > 31) throw new Error(MESSAGE);
  return n;
}

/** 1 -> "1st", 12 -> "12th". */
export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}
