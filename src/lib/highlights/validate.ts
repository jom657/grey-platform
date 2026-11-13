import { BANNED_WORDS } from "@/lib/blog/constants";
import { usEnglishHits } from "@/lib/blog/us-english";
import { pctChange } from "./lines";
import { BLOCKS, blockHasData, type Block, type MonthFacts, type Pair, type Paragraphs } from "./types";

/**
 * Checks an AI (or team-edited) paragraph set against the month's facts:
 * every number must come from the facts, plus the house style rules.
 */

const MAX_WORDS = 60;

/** "38.0" → "38", "1,634" → "1634": one spelling per number. */
function canon(n: number): string {
  return String(Number(n));
}

/** Allowed spellings: plain counts as "138", percentages as "38%". */
function addVariants(out: Set<string>, v: number | null | undefined, suffix = "") {
  if (v == null || !Number.isFinite(v)) return;
  for (const x of [v, Math.abs(v)]) {
    out.add(canon(Math.round(x)) + suffix);
    out.add(canon(Number(x.toFixed(1))) + suffix);
    out.add(canon(Number(x.toFixed(2))) + suffix);
  }
}
const pct = (out: Set<string>, v: number | null | undefined) => addVariants(out, v, "%");

function addPair(out: Set<string>, p: Pair) {
  addVariants(out, p.current);
  addVariants(out, p.prior);
  if (p.prior != null) {
    pct(out, pctChange(p.current, p.prior));
    addVariants(out, p.current - p.prior);
  }
}

/**
 * Numbers a paragraph may use: only its own block's facts (or every block when
 * `block` is omitted). Percentages only match real percentages; small counts
 * (1 to 10) and the report's year are allowed as plain numbers.
 */
export function allowedNumbers(f: MonthFacts, block?: Block): Set<string> {
  const out = new Set<string>();
  out.add(f.month.slice(0, 4));
  for (let i = 1; i <= 10; i++) out.add(String(i)); // "one of", "two months" written as digits
  const want = (b: Block) => !block || block === b;

  if (f.website && want("website")) {
    const w = f.website;
    [w.organicSessions, w.allSessions, w.users, w.newUsers, w.returningUsers].forEach((p) => addPair(out, p));
    pct(out, w.organicShare);
  }
  if (f.search && want("search")) {
    const s = f.search;
    addPair(out, s.clicks);
    addPair(out, s.impressions);
    pct(out, s.ctr.current);
    pct(out, s.ctr.prior);
    if (s.ctr.current != null && s.ctr.prior != null) pct(out, s.ctr.current - s.ctr.prior);
    addVariants(out, s.position.current);
    addVariants(out, s.position.prior);
    if (s.position.current != null && s.position.prior != null) addVariants(out, s.position.current - s.position.prior);
  }
  if (f.keywords && want("keywords")) {
    const k = f.keywords;
    [k.improved, k.declined, k.started, k.stopped, k.positionsGained, k.positionsLost,
      k.positionsGained - k.positionsLost].forEach((v) => addVariants(out, v));
    if (k.localPackToday) {
      addVariants(out, k.localPackToday.inPack);
      addVariants(out, k.localPackToday.tracked);
    }
  }
  if (f.gbp && want("gbp")) {
    const g = f.gbp;
    [g.calls, g.directions, g.websiteClicks, g.views].forEach((p) => addPair(out, p));
    if (g.dataThrough) addVariants(out, Number(g.dataThrough.slice(8, 10)));
  }
  if (f.maps && want("gbp")) {
    for (const l of f.maps.locations) {
      // Location names can hold street or suite numbers ("627 W Enid Ave").
      for (const n of l.label.match(/\d+(?:\.\d+)?/g) ?? []) addVariants(out, Number(n));
      // 21 = "not in the top 20": never a number the text may use, nor any change from it.
      const rank = (v: number | null) => (v != null && v < 21 ? v : null);
      addVariants(out, rank(l.avgRank.current));
      addVariants(out, rank(l.avgRank.prior));
      if (rank(l.avgRank.prior) != null && rank(l.avgRank.current) != null) addVariants(out, l.avgRank.prior! - l.avgRank.current);
      pct(out, l.top3Share.current);
      pct(out, l.top3Share.prior);
      if (l.top3Share.prior != null) pct(out, l.top3Share.current - l.top3Share.prior);
      for (const m of l.movers) {
        addVariants(out, rank(m.current));
        addVariants(out, rank(m.prior));
        if (rank(m.current) != null && rank(m.prior) != null) addVariants(out, m.prior - m.current);
      }
    }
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
  const errors: string[] = [];
  for (const block of BLOCKS) {
    const text = p[block];
    if (text == null || text.trim() === "") continue;
    if (!blockHasData(f, block)) {
      errors.push(`${block}: there is no data for this block, return null`);
      continue;
    }
    const words = text.trim().split(/\s+/).length;
    if (words > MAX_WORDS) errors.push(`${block}: ${words} words, keep it to ${MAX_WORDS}`);
    if (/[—–]/.test(text)) errors.push(`${block}: remove the em/en dash`);
    const banned = hasBannedWord(text);
    if (banned) errors.push(`${block}: don't use "${banned}"`);
    for (const [uk, us] of usEnglishHits(text)) errors.push(`${block}: write "${us}", not "${uk}"`);
    const allowed = allowedNumbers(f, block);
    for (const tok of text.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []) {
      const isPct = tok.endsWith("%");
      const n = Number(tok.replace(/[,%]/g, ""));
      if (!allowed.has(canon(n) + (isPct ? "%" : ""))) {
        errors.push(`${block}: ${tok} isn't in this block's numbers`);
      }
    }
  }
  return errors;
}
