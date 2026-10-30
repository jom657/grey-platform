import { BANNED_WORDS } from "@/lib/blog/constants";
import { usEnglishHits } from "@/lib/blog/us-english";
import { pctChange } from "./lines";
import { BLOCKS, type MonthFacts, type Pair, type Paragraphs } from "./types";

/**
 * Checks an AI (or team-edited) paragraph set against the month's facts:
 * every number must come from the facts, plus the house style rules.
 */

const MAX_WORDS = 60;

/** "38.0" → "38", "1,634" → "1634": one spelling per number. */
function canon(n: number): string {
  return String(Number(n));
}

function addVariants(out: Set<string>, v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return;
  for (const x of [v, Math.abs(v)]) {
    out.add(canon(Math.round(x)));
    out.add(canon(Number(x.toFixed(1))));
    out.add(canon(Number(x.toFixed(2))));
  }
}

function addPair(out: Set<string>, p: Pair) {
  addVariants(out, p.current);
  addVariants(out, p.prior);
  if (p.prior != null) {
    addVariants(out, pctChange(p.current, p.prior));
    addVariants(out, p.current - p.prior);
  }
}

export function allowedNumbers(f: MonthFacts): Set<string> {
  const out = new Set<string>();
  out.add(f.month.slice(0, 4));
  for (let i = 1; i <= 10; i++) out.add(String(i)); // "one of", "two months" written as digits

  if (f.website) {
    const w = f.website;
    [w.organicSessions, w.allSessions, w.users, w.newUsers, w.returningUsers].forEach((p) => addPair(out, p));
    addVariants(out, w.organicShare);
  }
  if (f.search) {
    const s = f.search;
    addPair(out, s.clicks);
    addPair(out, s.impressions);
    for (const v of [s.ctr, s.position]) {
      addVariants(out, v.current);
      addVariants(out, v.prior);
      if (v.current != null && v.prior != null) addVariants(out, v.current - v.prior);
    }
  }
  if (f.keywords) {
    const k = f.keywords;
    [k.improved, k.declined, k.started, k.stopped, k.positionsGained, k.positionsLost,
      k.positionsGained - k.positionsLost].forEach((v) => addVariants(out, v));
    if (k.localPackToday) {
      addVariants(out, k.localPackToday.inPack);
      addVariants(out, k.localPackToday.tracked);
    }
  }
  if (f.gbp) {
    const g = f.gbp;
    [g.calls, g.directions, g.websiteClicks, g.views].forEach((p) => addPair(out, p));
    if (g.dataThrough) addVariants(out, Number(g.dataThrough.slice(8, 10)));
  }
  return out;
}

function hasBannedWord(text: string): string | null {
  const lower = text.toLowerCase();
  for (const w of BANNED_WORDS) {
    const re = new RegExp(`\\b${w.replace(/[-]/g, "[- ]")}\\w*`, "i");
    if (re.test(lower)) return w;
  }
  return null;
}

/** Errors, prefixed by block; [] when the set passes. */
export function validateParagraphs(p: Paragraphs, f: MonthFacts): string[] {
  const allowed = allowedNumbers(f);
  const errors: string[] = [];
  for (const block of BLOCKS) {
    const text = p[block];
    if (text == null || text.trim() === "") continue;
    if (f[block] == null) {
      errors.push(`${block}: there is no data for this block, return null`);
      continue;
    }
    const words = text.trim().split(/\s+/).length;
    if (words > MAX_WORDS) errors.push(`${block}: ${words} words, keep it to ${MAX_WORDS}`);
    if (/[—–]/.test(text)) errors.push(`${block}: remove the em/en dash`);
    const banned = hasBannedWord(text);
    if (banned) errors.push(`${block}: don't use "${banned}"`);
    for (const [uk, us] of usEnglishHits(text)) errors.push(`${block}: write "${us}", not "${uk}"`);
    for (const tok of text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
      const n = Number(tok.replace(/,/g, ""));
      if (!allowed.has(canon(n))) errors.push(`${block}: ${tok} isn't in the month's numbers`);
    }
  }
  return errors;
}
