// "This month so far" on the client report: the 1st through the last day every connected source has
// loaded, against the same days of last month. Same store readers and tenant login as the monthly
// report (getClientReport); each part fails on its own. Before LIVE_MIN_DAYS are loaded the page
// shows last month's report with this month's What we did and Coming up (liveFallback).
import { withoutHighLevel } from "@/lib/portal/analytics";
import {
  highLevelAvailable,
  isLsaSource,
  platformLinks,
  readCoverage,
  readDashboardSources,
  readKpis,
  readLoadedThrough,
  readSearchAndProfile,
  readWeeklyQueryPositions,
  storeAccessFor,
  withStore,
  type ClientCoverage,
  type CoverageKind,
  type StoreClient,
  type WeeklyQueryRow,
} from "@/lib/analytics-store/read";
import type { WindowRange } from "@/lib/analytics/types";
import { shiftDay } from "@/lib/analytics/window";
import { MAX_LOOKBACK_MONTHS, firstFullMonth, historyWindow, lastMonths, liveWindow, shiftMonth, type LoadedThrough } from "@/lib/reports/months";
import { buildImprovements, type ImprovementInput } from "@/lib/reports/improvements";
import { toChannels, toHistory, toProfile, toSearch } from "@/lib/reports/dashboard-data";
import { buildRankings, readAiVisibility, readMapGrid } from "@/lib/reports/sections";
import { buildAnalyticsVerdict, buildHeadline, buildVerdict } from "@/lib/reports/verdict";
import { readWorkDone } from "@/lib/reports/work-done";
import { readComingUpTasks } from "@/lib/reports/coming-up-tasks";
import { getPlan } from "@/lib/reports/work-items";
import {
  EMPTY_WORK_DONE,
  loadReportContext,
  monthlyReport,
  readGoals,
  sanitizeForBrand,
  readNotes,
  section,
  type ClientReport,
  type LiveSection,
  type LiveTile,
} from "@/lib/reports/report-core";

/** Leads before Cost per lead is shown. */
const CPL_MIN_LEADS = 3;
/** Weeks read for the ranking movers: the last full week against 4 weeks earlier. */
const MOVER_WEEKS = 5;
/** Volume floors (current + prior) before a tile's rise is an improvement; Ad spend never is. */
const FLOORS: Partial<Record<LiveTile["key"], number>> = { calls: 5, leads: 3, gscClicks: 25, sessions: 50, gbpActions: 10, cpl: 0 };

const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "Dec 1–8", or "Nov 28–Dec 2" across months (inclusive days). */
export function dayRangeLabel(from: string, to: string): string {
  const a = shortDay(from);
  const b = shortDay(to);
  return from.slice(0, 7) === to.slice(0, 7) ? `${a}–${b.split(" ")[1]}` : `${a}–${b}`;
}

/** Store readers see LSA, and HighLevel forms only once HighLevel is fetched (live mode); never CallRail. */
function liveReadable(store: StoreClient): StoreClient {
  return highLevelAvailable() ? { ...store, sources: store.sources.filter((s) => s.kind !== "CALLRAIL") } : withoutHighLevel(store);
}

export async function getLiveClientReport(agencyId: string, clientAccountId: string, now: Date = new Date()): Promise<ClientReport> {
  const month = now.toISOString().slice(0, 7);
  const ctx = await loadReportContext(agencyId, clientAccountId);
  const { store } = ctx;
  const readable = store ? liveReadable(store) : null;
  const access = store ? storeAccessFor([store], { team: false }) : null;

  const [loaded, workDoneRaw, plan, comingUpRaw, goals] = await Promise.all([
    store && readable && access ? section("loaded through", () => withStore(access, (q) => readLoadedThrough(q, readable))) : Promise.resolve(null),
    section("work done", () => readWorkDone(agencyId, clientAccountId, month, { now })),
    section("plan", () => getPlan(agencyId, clientAccountId)),
    section("coming up tasks", () => readComingUpTasks(agencyId, clientAccountId, now)),
    readGoals(ctx, now),
  ]);
  const clean = await sanitizeForBrand(agencyId, workDoneRaw ?? EMPTY_WORK_DONE, comingUpRaw ?? []);
  const extras = { workDone: clean.workDone, plan, comingUpTasks: clean.comingUpTasks, goals };

  const lw = liveWindow(now, loaded ?? []);
  if ("fallback" in lw || !store || !readable || !access) {
    // A date only for a real "too early this month"; with nothing loaded (no store, a failed read,
    // no source with a stored day) there is no date to promise.
    const startsOn = "fallback" in lw && loaded?.length ? lw.startsOn : null;
    const report = await monthlyReport(ctx, shiftMonth(month, -1), now);
    return { ...report, ...extras, liveFallback: { startsOn } };
  }
  const { win, through, stale } = lw;
  const links = platformLinks(store);
  const lastFull = shiftMonth(month, -1);

  const [notes, read, weekly, history, mapGrid, aiVisibility] = await Promise.all([
    readNotes(agencyId, clientAccountId, month),
    section("live tiles", () =>
      withStore(access, async (q) => {
        const [kpis, search, coverage] = await Promise.all([
          readKpis(q, [readable], win),
          links.gsc || links.ga || links.gbp ? readDashboardSources(q, readable, win) : Promise.resolve(null),
          readCoverage(q, [readable], win),
        ]);
        return {
          kpis,
          gsc: links.gsc ? search?.gsc ?? null : null,
          ga: links.ga ? search?.ga ?? null : null,
          gbp: links.gbp ? search?.gbp ?? null : null,
          coverage: coverage.get(store.id) ?? {},
        };
      }),
    ),
    section("rankings", async () => {
      if (!links.gsc) return null;
      return withStore(access, (q) => readWeeklyQueryPositions(q, readable, moverWindow(through)));
    }),
    section("before and after", async () => {
      if (!links.gsc && !links.gbp) return null;
      const hist = await withStore(access, (q) => readSearchAndProfile(q, readable, historyWindow(shiftMonth(lastFull, -MAX_LOOKBACK_MONTHS), month)));
      return {
        before: links.gsc ? beforeAfter(hist.gsc?.daily ?? [], lastFull) : null,
        gscDaily: links.gsc ? hist.gsc?.daily ?? [] : [],
        gbpDaily: links.gbp ? hist.gbp?.daily ?? [] : [],
      };
    }),
    section("map grid", () => readMapGrid(clientAccountId)),
    section("ai visibility", () => readAiVisibility(store.clientKey, now)),
  ]);

  const tiles = read ? liveTiles(store, read, stale, loaded ?? []) : [];
  const improved = buildImprovements({
    movers: weekly ? movers(weekly.tracked, weekly.rows) : [],
    tiles: tiles.flatMap((t) => {
      const floor = FLOORS[t.key];
      return floor === undefined || t.value === null ? [] : [{ label: t.label, current: t.value, prior: t.prev, floor, lowerIsBetter: t.lowerIsBetter }];
    }),
    beforeAfter: history?.before ?? null,
  });
  const live: LiveSection = {
    through,
    currentLabel: dayRangeLabel(win.currentStart, through),
    priorLabel: dayRangeLabel(win.priorStart, shiftDay(win.priorEnd, -1)),
    tiles,
    improved,
    failed: !read,
  };

  const hero: ClientReport["hero"] = {
    beforeAfter: history?.before ? { from: history.before.from, to: history.before.to, fromMonth: history.before.fromMonth } : null,
    calls: null,
    third: null,
  };
  const headline = buildHeadline({ live, kpis: [], hero });

  return {
    client: ctx.client,
    agency: ctx.agency,
    month,
    months: lastMonths(now),
    hero,
    kpis: [],
    topSearches: (read?.gsc?.topQueries ?? []).slice(0, 10).map((r) => ({
      query: r.query,
      clicks: r.clicks,
      position: r.position,
      positionChange: r.positionPrior === null ? null : Math.round((r.positionPrior - r.position) * 10) / 10,
    })),
    rankings: weekly ? liveRankings(weekly.tracked, weekly.rows) : null,
    mapGrid,
    aiVisibility,
    notes,
    empty: !!read && tiles.every((t) => t.value === null),
    analytics: {
      search: toSearch(read?.gsc ?? null, read?.coverage.gsc === true),
      channels: toChannels(read?.ga ?? null),
      profile: toProfile(read?.gbp ?? null),
      history: history ? toHistory(history.gscDaily, history.gbpDaily, month) : null,
    },
    ...extras,
    headline,
    verdict: buildVerdict({ live: true, month, headline }),
    analyticsVerdict: buildAnalyticsVerdict({ headline }),
    live,
    liveFallback: null,
  };
}

/**
 * The rankings card over the MOVER_WEEKS weeks ending on the loaded day, labelled as a rolling window
 * (not a calendar month). Left out when the final week has no data, since its counts would read as all
 * searches below 20.
 */
function liveRankings(tracked: string[], rows: WeeklyQueryRow[]) {
  const finalWeek = new Set(tracked);
  if (!rows.some((r) => r.week === MOVER_WEEKS - 1 && r.impressions > 0 && finalWeek.has(r.query))) return null;
  const built = buildRankings(tracked, rows, MOVER_WEEKS);
  return built ? { ...built, period: `the last ${MOVER_WEEKS} weeks` } : null;
}

/** The MOVER_WEEKS full weeks ending on `through` (inclusive). */
function moverWindow(through: string): WindowRange {
  const currentEnd = shiftDay(through, 1);
  const currentStart = shiftDay(currentEnd, -7 * MOVER_WEEKS);
  return { currentStart, currentEnd, priorStart: shiftDay(currentStart, -7 * MOVER_WEEKS), priorEnd: currentStart, days: 7 * MOVER_WEEKS };
}

/**
 * Each tracked search's position in the last week against the first (null when it had no impressions
 * then), rounded for the sentence. buildImprovements prints the number it gets and buckets on it, so a
 * search whose rounding alone puts it in the top 3 or top 10 (3.4 → 3, 10.4 → 10) is left out.
 */
function movers(tracked: string[], rows: WeeklyQueryRow[]): ImprovementInput["movers"] {
  const at = (week: number) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.week === week && r.impressions > 0) m.set(r.query, r.posx / r.impressions);
    return m;
  };
  const first = at(0);
  const last = at(MOVER_WEEKS - 1);
  const roundedInto = (raw: number, top: number) => Math.round(raw) <= top && raw > top;
  return tracked.flatMap((query) => {
    const raw = last.get(query);
    if (raw === undefined || roundedInto(raw, 3) || roundedInto(raw, 10)) return [];
    const from = first.get(query);
    return [{ query, from: from === undefined ? null : Math.round(from), to: Math.round(raw) }];
  });
}

/** First full month's Search Console clicks against last month's. */
function beforeAfter(daily: { date: string; clicks: number; impressions: number }[], lastFull: string): ImprovementInput["beforeAfter"] {
  const first = firstFullMonth(daily);
  if (!first || first.month >= lastFull) return null;
  const to = daily.filter((d) => d.date.startsWith(lastFull)).reduce((n, d) => n + d.clicks, 0);
  return to > 0 ? { fromMonth: first.month, from: first.clicks, to } : null;
}

type LiveRead = {
  kpis: Awaited<ReturnType<typeof readKpis>>;
  gbp: { hasData: boolean; summary: { current: { calls: number }; prior: { calls: number } } } | null;
  coverage: ClientCoverage;
};

function liveTiles(store: StoreClient, read: LiveRead, stale: LoadedThrough[], loaded: LoadedThrough[]): LiveTile[] {
  const links = platformLinks(store);
  const forms = highLevelAvailable() && store.sources.some((s) => s.kind === "GHL");
  const regularAds = store.sources.some((s) => s.kind === "GOOGLE_ADS" && !isLsaSource(store, s));
  const leadKinds: CoverageKind[] = [...(links.lsa ? ["lsa" as const] : []), ...(forms ? ["forms" as const] : [])];
  // Ad spend includes the LSA account's spend, so LSA counts for its staleness and coverage too.
  const spendKinds: CoverageKind[] = [...(regularAds ? ["ads" as const] : []), ...(links.fb ? ["fb" as const] : []), ...(links.lsa ? ["lsa" as const] : [])];
  const { kpis } = read;

  const tile = (key: LiveTile["key"], label: string, kinds: CoverageKind[], current: number, prior: number, lowerIsBetter?: boolean): LiveTile => {
    const base: LiveTile = { key, label, value: current, prev: null, ...(lowerIsBetter ? { lowerIsBetter } : {}) };
    const nothingLoaded = !loaded.some((l) => kinds.includes(l.kind)) || (kinds.includes("gbp") && !read.gbp?.hasData);
    if (nothingLoaded) return { ...base, noData: true, reason: "No data yet" };
    const behind = stale.filter((s) => kinds.includes(s.kind)).map((s) => s.through).sort()[0];
    if (behind) return { ...base, stale: true, reason: `Not updated since ${shortDay(behind)}` };
    if (!kinds.every((k) => read.coverage[k] === true)) return { ...base, reason: "No earlier data yet" };
    return { ...base, prev: prior > 0 ? prior : null };
  };

  const tiles: LiveTile[] = [];
  if (links.gbp) tiles.push(tile("calls", "Calls", ["gbp"], read.gbp?.summary.current.calls ?? 0, read.gbp?.summary.prior.calls ?? 0));
  if (leadKinds.length) tiles.push(tile("leads", "Leads", leadKinds, kpis.leads.current, kpis.leads.prior));
  if (links.gsc) tiles.push(tile("gscClicks", "Search clicks", ["gsc"], kpis.gscClicks.current, kpis.gscClicks.prior));
  if (links.ga) tiles.push(tile("sessions", "Website visits", ["ga"], kpis.sessions.current, kpis.sessions.prior));
  if (links.gbp) tiles.push(tile("gbpActions", "Profile actions", ["gbp"], kpis.gbpActions.current, kpis.gbpActions.prior));
  if (spendKinds.length) {
    // Spend itself isn't shown to the client; it only feeds Cost per lead.
    if (leadKinds.length && kpis.leads.current >= CPL_MIN_LEADS) {
      const cpl = (spend: number, leads: number) => (leads > 0 ? Math.round((spend / leads) * 100) / 100 : 0);
      tiles.push(tile("cpl", "Cost per lead", [...spendKinds, ...leadKinds], cpl(kpis.spend.current, kpis.leads.current), cpl(kpis.spend.prior, kpis.leads.prior), true));
    }
  }
  return tiles;
}
