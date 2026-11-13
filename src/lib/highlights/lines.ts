import type { Block, MonthFacts, Pair } from "./types";

/**
 * A month's facts as plain sentences, one per number. Pure: used for the
 * report, the AI prompt and the number check. Lines with no data are left out.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Percent change, one decimal; null when prior is 0. */
export function pctChange(current: number, prior: number): number | null {
  if (prior === 0) return null;
  return Number((((current - prior) / prior) * 100).toFixed(1));
}

const int = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
const one = (n: number) => String(Number(n.toFixed(1)));

function pairLine(label: string, v: Pair): string | null {
  const { current, prior } = v;
  if (prior == null) return current === 0 ? null : `${label}: ${int(current)} this month.`;
  if (current === 0 && prior === 0) return null;
  if (prior === 0) return `${label}: ${int(current)} this month, none the month before.`;
  const pct = pctChange(current, prior)!;
  if (Math.abs(pct) < 0.5) return `${label} held steady at ${int(current)}.`;
  const dir = pct > 0 ? "increased" : "decreased";
  return `${label} ${dir} by ${one(Math.abs(pct))}%, from ${int(prior)} to ${int(current)}.`;
}

function ctrLine(ctr: { current: number | null; prior: number | null }): string | null {
  if (ctr.current == null) return null;
  const now = one(ctr.current);
  if (ctr.prior == null) return `Click rate was ${now}%.`;
  const before = one(ctr.prior);
  if (now === before) return `Click rate held steady at ${now}%.`;
  return `Click rate ${ctr.current > ctr.prior ? "improved" : "dropped"} from ${before}% to ${now}%.`;
}

function positionLine(pos: { current: number | null; prior: number | null }): string | null {
  if (pos.current == null) return null;
  const now = pos.current.toFixed(1);
  if (pos.prior == null) return `Average position was ${now}.`;
  const before = pos.prior.toFixed(1);
  const diff = pos.prior - pos.current; // positive = moved up
  if (Math.abs(diff) < 0.05) return `Average position held steady at ${now}.`;
  return diff > 0
    ? `Average position improved from ${before} to ${now}, a gain of ${diff.toFixed(1)} places.`
    : `Average position slipped from ${before} to ${now}.`;
}

const kw = (n: number) => (n === 1 ? "keyword" : "keywords");

function keywordLine(k: NonNullable<MonthFacts["keywords"]>): string | null {
  const sentences: string[] = [];

  const moves: string[] = [];
  if (k.improved > 0) moves.push(`${k.improved} ${kw(k.improved)} moved up`);
  if (k.declined > 0) moves.push(k.improved > 0 ? `${k.declined} moved down` : `${k.declined} ${kw(k.declined)} moved down`);
  if (moves.length) {
    const net = k.positionsGained - k.positionsLost;
    const tail = net > 0 ? `, a net gain of ${net} positions` : net < 0 ? `, a net loss of ${-net} positions` : "";
    sentences.push(`${moves.join(" and ")}${tail}.`);
  }

  if (k.started > 0 && k.stopped > 0) {
    sentences.push(`${k.started} new ${kw(k.started)} started showing and ${k.stopped} stopped.`);
  } else if (k.started > 0) {
    sentences.push(`${k.started} new ${kw(k.started)} started showing.`);
  } else if (k.stopped > 0) {
    sentences.push(`${k.stopped} ${kw(k.stopped)} stopped showing.`);
  }
  return sentences.length ? sentences.join(" ") : null;
}

const keep = (xs: (string | null)[]) => xs.filter((x): x is string => !!x);

/** Google Maps grid lines (SEO Utils), per location. Ranks: lower is better;
 *  21 is the import's "not in the top 20" value and is never written as a number. */
const NOT_FOUND = 21;
const out20 = (n: number) => n >= NOT_FOUND;

function avgRankLine(label: string, r: { current: number; prior: number | null }): string {
  const head = `Google Maps grid (${label}):`;
  if (r.prior == null) return out20(r.current) ? `${head} not in the top 20.` : `${head} average rank ${one(r.current)}.`;
  if (out20(r.current) && out20(r.prior)) return `${head} not in the top 20, same as the month before.`;
  if (out20(r.current)) return `${head} not in the top 20, from average rank ${one(r.prior)} the month before.`;
  if (out20(r.prior)) return `${head} average rank ${one(r.current)}, up from outside the top 20 the month before.`;
  return `${head} average rank ${one(r.current)}, from ${one(r.prior)} the month before.`;
}

function moverText(m: { keyword: string; current: number; prior: number }): string {
  if (out20(m.prior)) return `${m.keyword} from outside the top 20 to ${one(m.current)}`;
  if (out20(m.current)) return `${m.keyword} ${one(m.prior)} to outside the top 20`;
  return `${m.keyword} ${one(m.prior)} to ${one(m.current)}`;
}

function mapLines(maps: MonthFacts["maps"]): string[] {
  const out: string[] = [];
  for (const l of maps?.locations ?? []) {
    out.push(avgRankLine(l.label, l.avgRank));
    out.push(
      l.top3Share.prior == null
        ? `Top 3 on ${one(l.top3Share.current)}% of the grid.`
        : `Top 3 on ${one(l.top3Share.current)}% of the grid, from ${one(l.top3Share.prior)}%.`
    );
    if (l.movers.length) out.push(`Biggest moves: ${l.movers.map(moverText).join("; ")}.`);
  }
  return out;
}

export function factsToLines(f: MonthFacts): Record<Block, string[]> {
  const w = f.website;
  const s = f.search;
  const k = f.keywords;
  const g = f.gbp;

  return {
    website: w
      ? keep([
          pairLine("Organic search sessions", w.organicSessions),
          pairLine("Website sessions", w.allSessions),
          pairLine("Website users", w.users),
          pairLine("New users", w.newUsers),
          pairLine("Returning users", w.returningUsers),
          w.organicShare ? `Organic search brought ${one(w.organicShare)}% of all sessions.` : null,
        ])
      : [],
    search: s
      ? keep([
          pairLine("Clicks from Google", s.clicks),
          pairLine("Times shown in Google", s.impressions),
          ctrLine(s.ctr),
          positionLine(s.position),
        ])
      : [],
    keywords: k
      ? keep([
          keywordLine(k),
          k.localPackToday && k.localPackToday.tracked > 0
            ? `Today the business shows in the Local Pack for ${k.localPackToday.inPack} of ${k.localPackToday.tracked} tracked keywords.`
            : null,
        ])
      : [],
    gbp: [
      ...(g
        ? keep([
            pairLine("Calls", g.calls),
            pairLine("Direction requests", g.directions),
            pairLine("Website clicks", g.websiteClicks),
            pairLine("Profile views", g.views),
            g.dataThrough
              ? `Business Profile data runs through ${MONTHS[Number(g.dataThrough.slice(5, 7)) - 1]} ${Number(g.dataThrough.slice(8, 10))}.`
              : null,
          ])
        : []),
      ...mapLines(f.maps),
    ],
  };
}
