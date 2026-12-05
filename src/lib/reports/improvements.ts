/**
 * "What improved" sentences for the live client page. Pure: positive
 * changes only, never a decline, at most MAX_IMPROVEMENTS.
 */

export const MAX_IMPROVEMENTS = 5;

export type ImprovementInput = {
  movers: { query: string; from: number | null; to: number }[];
  tiles: {
    label: string;
    current: number;
    prior: number | null;
    /** Minimum current + prior before a change is worth mentioning. */
    floor: number;
    lowerIsBetter?: boolean;
  }[];
  beforeAfter: { fromMonth: string; from: number; to: number } | null;
};

const MIN_CHANGE = 0.1;
const MAX_PERCENT = 999;

const num = (n: number) => n.toLocaleString("en-US");

function moverSentence(query: string, from: number | null, to: number): string {
  return from === null
    ? `"${query}" reached position ${to} on Google`
    : `"${query}" moved from ${from} to ${to} on Google`;
}

function tileSentence(t: ImprovementInput["tiles"][number]): string | null {
  const { prior, current } = t;
  if (prior === null || prior <= 0) return null;
  if (current + prior < t.floor) return null;
  // Lower is better at 0 means nothing to compare (no spend, no leads), not "down 100%".
  if (t.lowerIsBetter && current <= 0) return null;
  const change = t.lowerIsBetter ? (prior - current) / prior : (current - prior) / prior;
  if (change < MIN_CHANGE) return null;
  const n = Math.round(change * 100);
  if (n > MAX_PERCENT) return `${t.label} more than 10×`;
  return `${t.label} ${t.lowerIsBetter ? "down" : "up"} ${n}%`;
}

function monthName(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: "long",
    timeZone: "UTC",
  });
}

export function buildImprovements(input: ImprovementInput): string[] {
  const out: string[] = [];

  for (const m of input.movers) {
    if (m.to <= 3 && (m.from === null || m.from > 3)) out.push(moverSentence(m.query, m.from, m.to));
  }
  for (const m of input.movers) {
    if (m.to > 3 && m.to <= 10 && (m.from === null || m.from > 10)) {
      out.push(moverSentence(m.query, m.from, m.to));
    }
  }
  for (const t of input.tiles) {
    const s = tileSentence(t);
    if (s) out.push(s);
  }
  const ba = input.beforeAfter;
  if (ba && ba.to > ba.from) {
    out.push(
      `Search clicks went from ${num(ba.from)} in ${monthName(ba.fromMonth)} to ${num(ba.to)} last month`,
    );
  }

  return out.slice(0, MAX_IMPROVEMENTS);
}
