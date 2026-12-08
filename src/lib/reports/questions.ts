// The client report Overview's four questions (spec 2026-12-09-client-report-overview-questions):
// more customers, worth it, found on Google. Stored data only, read on the agency's tenant login
// and tenantDb; a source that isn't linked, is behind or has nothing stored is null, never 0.
import { tenantDb } from "@/lib/tenant/db";
import { withoutHighLevel } from "@/lib/portal/analytics";
import {
  platformLinks,
  readChannelTotals,
  readCoverage,
  readLoadedThrough,
  readLsaLeadNames,
  readQuestionTotals,
  readWeeklyQueryPositions,
  storeAccessFor,
  withStore,
  type ChannelTotals,
  type ClientCoverage,
  type CoverageKind,
  type QuestionTotals,
} from "@/lib/analytics-store/read";
import type { WindowRange } from "@/lib/analytics/types";
import { shiftDay } from "@/lib/analytics/window";
import { dayDiff, type LoadedThrough } from "@/lib/reports/months";
import { buildRankings, type Rankings } from "@/lib/reports/sections";
import { clientReviews, type ClientReviews } from "@/lib/project-analytics/activity";
import type { HeadlineKey, ReportContext } from "@/lib/reports/report-core";

const MAX_NAME = 40;
const NO_NAME = "New customer";

/** "sam  whitfield" → "Sam W."; empty, or only an email / phone / symbols → "New customer". */
export function shortName(raw: string | null): string {
  if (!raw) return NO_NAME;
  const words = raw
    .split(/\s+/)
    // A word with an @ or a digit is contact detail, never part of a name.
    .filter((w) => !/[@\d]/.test(w))
    .map((w) => w.replace(/[^\p{L}'-]/gu, "").replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => /\p{L}/u.test(w));
  if (!words.length) return NO_NAME;
  const upper = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const first = upper(words[0]).slice(0, MAX_NAME - 3);
  if (words.length === 1) return first;
  return `${first} ${words[words.length - 1].charAt(0).toUpperCase()}.`;
}


export type Channel = ChannelTotals["channel"];
export type Compared = { value: number; prev: number | null; lastYear: number | null };
export type ReportQuestions = {
  customers: { leads: Compared | null; byChannel: { channel: Channel; n: number }[]; calls: Compared | null; latest: { name: string; at: string }[] } | null;
  value: { byChannel: { channel: Channel; costPerLead: number; prev: number | null }[] } | null;
  found: {
    pageOne: { value: number; prev: number } | null;
    rating: { average: number; total: number; newInPeriod: number } | null;
    traffic: { searchClicks: { value: number; prev: number | null } | null; visits: { value: number; prev: number | null } | null } | null;
  } | null;
};

type Flags = Partial<Record<CoverageKind, boolean>>;
export type QuestionInputs = {
  channels: ChannelTotals[];
  channelsLastYear: ChannelTotals[] | null;
  gbpCalls: { current: number; prior: number; lastYear: number | null } | null;
  clicks: { current: number; prior: number } | null;
  visits: { current: number; prior: number } | null;
  /** The earlier window is covered, per kind. */
  covered: Flags;
  /** The same window a year earlier is covered, per kind. */
  coveredLastYear: Flags;
  /** Stored and up to date for this window, per kind. */
  rows: Flags;
  names: { name: string | null; at: string }[];
  rankings: Rankings | null;
  reviews: ClientReviews | null;
};

const CHANNEL_ORDER: Channel[] = ["lsa", "google-ads", "facebook-ads"];
const KIND: Record<Channel, CoverageKind> = { lsa: "lsa", "google-ads": "ads", "facebook-ads": "fb" };
const MAX_LATEST = 8;
const money = (n: number) => Math.round(n * 100) / 100;
const positive = (n: number) => (n > 0 ? n : null);

/** The four questions from raw reads; pure. Null when no part has data. */
export function buildQuestions(input: QuestionInputs): ReportQuestions | null {
  const { rows, covered, coveredLastYear } = input;
  const chans = CHANNEL_ORDER.flatMap((c) => input.channels.filter((t) => t.channel === c && rows[KIND[c]] === true));
  // Each channel rounds on its own (conversions can be fractional), so the breakdown adds up to the total.
  const sum = (xs: ChannelTotals[], pick: (t: ChannelTotals) => number) => xs.reduce((s, t) => s + Math.round(pick(t)), 0);

  let leads: Compared | null = null;
  if (chans.length) {
    const kinds = chans.map((t) => KIND[t.channel]);
    const lastYearRows = input.channelsLastYear?.filter((t) => kinds.includes(KIND[t.channel])) ?? null;
    leads = {
      value: sum(chans, (t) => t.results),
      prev: kinds.every((k) => covered[k] === true) ? positive(sum(chans, (t) => t.resultsPrior)) : null,
      lastYear: lastYearRows && kinds.every((k) => coveredLastYear[k] === true) ? positive(sum(lastYearRows, (t) => t.results)) : null,
    };
  }
  const byChannel = chans.map((t) => ({ channel: t.channel, n: Math.round(t.results) })).filter((c) => c.n > 0);

  const g = input.gbpCalls;
  const calls: Compared | null =
    g && rows.gbp === true
      ? { value: g.current, prev: covered.gbp === true ? positive(g.prior) : null, lastYear: coveredLastYear.gbp === true && g.lastYear !== null ? positive(g.lastYear) : null }
      : null;
  const latest = rows.lsa === true ? input.names.slice(0, MAX_LATEST).map((n) => ({ name: shortName(n.name), at: n.at })) : [];
  const customers = leads || calls || latest.length ? { leads, byChannel, calls, latest } : null;

  const costs = chans
    .filter((t) => t.spend > 0 && t.results > 0)
    .map((t) => ({
      channel: t.channel,
      costPerLead: money(t.spend / t.results),
      prev: covered[KIND[t.channel]] === true && t.spendPrior > 0 && t.resultsPrior > 0 ? money(t.spendPrior / t.resultsPrior) : null,
    }));
  const value = costs.length ? { byChannel: costs } : null;

  const pageOne = input.rankings && rows.gsc === true ? { value: input.rankings.top10, prev: input.rankings.before.top10 } : null;
  const r = input.reviews;
  const rating = r ? { average: money(r.average), total: r.total, newInPeriod: r.inPeriod } : null;
  const fig = (x: { current: number; prior: number } | null, kind: CoverageKind) =>
    x && rows[kind] === true ? { value: x.current, prev: covered[kind] === true ? positive(x.prior) : null } : null;
  const searchClicks = fig(input.clicks, "gsc");
  const visits = fig(input.visits, "ga");
  const traffic = searchClicks || visits ? { searchClicks, visits } : null;
  const found = pageOne || rating || traffic ? { pageOne, rating, traffic } : null;

  return customers || value || found ? { customers, value, found } : null;
}

/** Leaves out the lines whose headline item the agency unticked on a published report. */
export function applyShown(q: ReportQuestions | null | undefined, hidden: Set<HeadlineKey>): ReportQuestions | null {
  if (!q) return null;
  let customers = q.customers;
  if (customers && (hidden.has("leads") || hidden.has("calls"))) {
    const c = { ...customers, ...(hidden.has("leads") ? { leads: null, byChannel: [] } : {}), ...(hidden.has("calls") ? { calls: null } : {}) };
    customers = c.leads || c.calls || c.latest.length ? c : null;
  }
  let found = q.found;
  if (found?.traffic && (hidden.has("gscClicks") || hidden.has("sessions"))) {
    const t = { searchClicks: hidden.has("gscClicks") ? null : found.traffic.searchClicks, visits: hidden.has("sessions") ? null : found.traffic.visits };
    const traffic = t.searchClicks || t.visits ? t : null;
    found = found.pageOne || found.rating || traffic ? { ...found, traffic } : null;
  }
  return customers || q.value || found ? { customers, value: q.value, found } : null;
}

/** Every date a calendar year earlier (29 Feb → 28 Feb). */
export function shiftYear(win: WindowRange): WindowRange {
  const back = (d: string) => {
    const y = String(Number(d.slice(0, 4)) - 1);
    const md = d.slice(5) === "02-29" ? "02-28" : d.slice(5);
    return `${y}-${md}`;
  };
  const currentStart = back(win.currentStart);
  const currentEnd = back(win.currentEnd);
  return { currentStart, currentEnd, priorStart: back(win.priorStart), priorEnd: back(win.priorEnd), days: dayDiff(currentStart, currentEnd) };
}

/** One part: a failure is logged and the part is null, never a thrown report. */
async function part<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[client-report] questions ${name} failed:`, err instanceof Error ? err.message : "error");
    return null;
  }
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export type QuestionOptions = {
  /** Kinds the live window says are behind: hidden, never a partial count. */
  stale?: CoverageKind[];
  /** What the calling report already read for `win`, so it isn't read twice. */
  pre?: { loaded?: LoadedThrough[]; totals?: QuestionTotals; coverage?: ClientCoverage };
};

/**
 * The four questions for `win`, on the agency's tenant store login and tenantDb. No HighLevel is read.
 * Reviews, the window's numbers, the rankings and last year each fail on their own. The window's numbers
 * share one transaction, so a failed query there hides all of them (a Postgres error aborts the rest).
 */
export async function readReportQuestions(ctx: ReportContext, win: WindowRange, opts: QuestionOptions = {}): Promise<ReportQuestions | null> {
  const { stale = [], pre = {} } = opts;
  const store = ctx.store;
  const readable = store ? withoutHighLevel(store) : null;
  const access = store ? storeAccessFor([store], { team: false }) : null;
  const links = store ? platformLinks(store) : null;
  const lastYear = shiftYear(win);
  // Coverage of the last-year window itself: its earliest day must reach the window's start.
  const lastYearCoverWin: WindowRange = { ...lastYear, priorStart: lastYear.currentStart, priorEnd: lastYear.currentStart };
  const weeks = Math.floor(win.days / 7);
  const coverageOf = async (q: Parameters<typeof readCoverage>[0], w: WindowRange) => (await readCoverage(q, [readable!], w)).get(store!.id) ?? {};

  const [reviews, core, weekly] = await Promise.all([
    part("reviews", () => clientReviews(tenantDb(ctx.agencyId), ctx.clientAccountId, { start: utc(win.currentStart), end: utc(win.currentEnd) }, utc(win.currentEnd))),
    readable && access && links
      ? part("numbers", () =>
          withStore(access, async (q) => {
            const [loaded, totals, coverage, ly, channels, names] = await Promise.all([
              pre.loaded ?? readLoadedThrough(q, readable),
              pre.totals ?? readQuestionTotals(q, readable, win),
              pre.coverage ?? coverageOf(q, win),
              coverageOf(q, lastYearCoverWin),
              readChannelTotals(q, [readable], win),
              links.lsa ? readLsaLeadNames(q, readable, win, MAX_LATEST) : Promise.resolve([]),
            ]);
            return { loaded, totals, coverage, ly, channels, names };
          }),
        )
      : Promise.resolve(null),
    readable && access && links?.gsc && weeks >= 2 ? part("rankings", () => withStore(access, (q) => readWeeklyQueryPositions(q, readable, win))) : Promise.resolve(null),
  ]);
  if (!core || !readable || !access || !links) return buildQuestions(emptyInputs(reviews));

  const ly = core.ly;
  const anyLy = (["lsa", "ads", "fb"] as const).some((k) => ly[k] === true);
  const last =
    anyLy || (links.gbp && ly.gbp === true)
      ? await part("last year", () =>
          withStore(access, async (q) => {
            const [channels, totals] = await Promise.all([
              anyLy ? readChannelTotals(q, [readable], lastYear) : Promise.resolve(null),
              links.gbp && ly.gbp === true ? readQuestionTotals(q, readable, lastYear) : Promise.resolve(null),
            ]);
            return { channels, totals };
          }),
        )
      : null;

  const rows: Flags = {};
  for (const l of core.loaded) if (l.through >= win.currentStart && !stale.includes(l.kind)) rows[l.kind] = true;
  const calls = core.totals.gbpCalls;
  if (!calls) rows.gbp = false;
  // The rankings compare the first and last full week: Search Console must be loaded through the last one,
  // or an empty last week reads as a drop to 0.
  const lastWeekEnd = shiftDay(win.currentStart, weeks * 7 - 1);
  const gscComplete = core.loaded.some((l) => l.kind === "gsc" && l.through >= lastWeekEnd) && !stale.includes("gsc");
  const t = core.totals;
  return buildQuestions({
    channels: core.channels,
    channelsLastYear: last?.channels ?? null,
    gbpCalls: calls ? { current: calls.current, prior: calls.prior, lastYear: last?.totals?.gbpCalls?.current ?? null } : null,
    clicks: links.gsc ? t.gscClicks : null,
    visits: links.ga ? t.sessions : null,
    covered: core.coverage,
    coveredLastYear: ly,
    rows,
    names: core.names,
    rankings: weekly && gscComplete ? buildRankings(weekly.tracked, weekly.rows, weeks) : null,
    reviews,
  });
}

function emptyInputs(reviews: ClientReviews | null): QuestionInputs {
  return { channels: [], channelsLastYear: null, gbpCalls: null, clicks: null, visits: null, covered: {}, coveredLastYear: {}, rows: {}, names: [], rankings: null, reviews };
}
