// A period snapshot for a monthly client report draft: the headline numbers, work done and the other
// seeds over a chosen start..end, read through the same store readers and tenant login as the live
// report. Each part fails on its own (an empty part, never a throw). A source that isn't linked, or has
// nothing stored for the window, is left out: never a 0 for a missing source.
import { highLevelAvailable, platformLinks, readCoverage, readDashboardSources, readKpis, readLoadedThrough, storeAccessFor, withStore, type CoverageKind, type StoreClient } from "@/lib/analytics-store/read";
import type { WindowRange } from "@/lib/analytics/types";
import { shiftDay } from "@/lib/analytics/window";
import { dayDiff, shiftMonth } from "@/lib/reports/months";
import { buildImprovements } from "@/lib/reports/improvements";
import { FLOORS, liveReadable } from "@/lib/reports/live-report";
import { loadReportContext, readGoals, section, type HeadlineKey, type ReportGoals } from "@/lib/reports/report-core";
import { listReportNotes } from "@/lib/reports/notes";
import { readWorkDoneRange } from "@/lib/reports/work-done";
import { getPlan } from "@/lib/reports/work-items";
import type { ReportContentV1 } from "@/lib/reports/monthly/content";
import { readReportQuestions, type ReportQuestions } from "@/lib/reports/questions";
import { readReportAiVisibility, type ReportAiVisibility } from "@/lib/ai-visibility/report";

const MAX_HEADLINE = 4;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const PERIOD_ERROR = "Pick dates in this month or the one before";

/** Same keys and labels as buildHeadline's ORDER. */
const LABELS: Record<HeadlineKey, string> = { calls: "Calls", leads: "Leads", gscClicks: "Clicks from Google", sessions: "Website visits", gbpActions: "Profile actions" };
const ORDER: HeadlineKey[] = ["calls", "leads", "gscClicks", "sessions", "gbpActions"];
/** The labels the live "What improved" sentences use. */
const IMPROVE_LABELS: Record<HeadlineKey, string> = { calls: "Calls", leads: "Leads", gscClicks: "Search clicks", sessions: "Website visits", gbpActions: "Profile actions" };

/** start..end inclusive as the current window, the same number of days just before it as the prior. */
export function periodWindow(start: string, end: string): WindowRange {
  const currentEnd = shiftDay(end, 1);
  const days = dayDiff(start, currentEnd);
  return { currentStart: start, currentEnd, priorStart: shiftDay(start, -days), priorEnd: start, days };
}

/** start ≤ end ≤ today, both inside `month` or the month before it. */
export function validPeriod(start: string, end: string, month: string, now: Date): void {
  if (!MONTH_RE.test(month)) throw new Error(PERIOD_ERROR);
  const today = now.toISOString().slice(0, 10);
  const allowed = new Set([month, shiftMonth(month, -1)]);
  const ok = DAY_RE.test(start) && DAY_RE.test(end) && start <= end && end <= today && allowed.has(start.slice(0, 7)) && allowed.has(end.slice(0, 7));
  if (!ok || Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) throw new Error(PERIOD_ERROR);
}

type Snapshot = {
  headline: ReportContentV1["headline"];
  improvedCandidates: string[];
  work: ReportContentV1["work"];
  comingUp: string;
  notesSeed: string;
  goals: ReportGoals | null;
  questions: ReportQuestions | null;
  aiVisibility: ReportAiVisibility | null;
  clientName: string;
  brandName: string;
};

export async function buildSnapshot(agencyId: string, clientAccountId: string, period: { start: string; end: string }, now: Date = new Date()): Promise<Snapshot> {
  const { start, end } = period;
  const ctx = await loadReportContext(agencyId, clientAccountId);
  const { store } = ctx;
  const win = periodWindow(start, end);

  const [numbers, work, plan, notes, goals, questions, aiVisibility] = await Promise.all([
    store ? section("numbers", () => readNumbers(store, win)) : Promise.resolve(null),
    section("work done", () => readWorkDoneRange(agencyId, clientAccountId, start, end, { now, includeHidden: true, limit: 500 })),
    section("plan", () => getPlan(agencyId, clientAccountId)),
    section("notes", () => listReportNotes(agencyId, clientAccountId, end.slice(0, 7))),
    readGoals(ctx, now),
    section("questions", () => readReportQuestions(ctx, win)),
    section("ai visibility", () => readReportAiVisibility(agencyId, clientAccountId, new Date(`${end}T23:59:59.999Z`), now)),
  ]);

  const tiles = numbers ?? [];
  const headline = tiles.slice(0, MAX_HEADLINE).map((t) => ({ key: t.key, label: LABELS[t.key], value: t.value, prev: t.prev, shown: true }));
  const improvedCandidates = buildImprovements({
    movers: [],
    tiles: tiles.flatMap((t) => {
      const floor = FLOORS[t.key];
      return floor === undefined ? [] : [{ label: IMPROVE_LABELS[t.key], current: t.value, prior: t.prev, floor }];
    }),
    beforeAfter: null,
  });

  return {
    headline,
    improvedCandidates,
    work: (work?.items ?? []).map((i) => ({ kind: i.kind, title: i.text, url: i.url, doneOn: i.day, hidden: i.hidden === true })),
    comingUp: plan?.body ?? "",
    notesSeed: (notes ?? []).map((n) => n.body).join("\n\n"),
    goals,
    questions,
    aiVisibility: aiVisibility ?? null,
    clientName: ctx.client.name,
    brandName: ctx.agency.brandName,
  };
}

type Tile = { key: HeadlineKey; value: number; prev: number | null };

/** One tile per linked source that has stored rows in the window, in headline order. */
async function readNumbers(store: StoreClient, win: WindowRange): Promise<Tile[]> {
  const readable = liveReadable(store);
  const access = storeAccessFor([store], { team: false });
  const links = platformLinks(store);
  const forms = highLevelAvailable() && store.sources.some((s) => s.kind === "GHL");
  const leadKinds: CoverageKind[] = [...(links.lsa ? ["lsa" as const] : []), ...(forms ? ["forms" as const] : [])];

  const read = await withStore(access, async (q) => {
    const [loaded, kpis, dash, coverage] = await Promise.all([
      readLoadedThrough(q, readable),
      readKpis(q, [readable], win),
      links.gsc || links.ga || links.gbp ? readDashboardSources(q, readable, win) : Promise.resolve(null),
      readCoverage(q, [readable], win),
    ]);
    return { loaded, kpis, gbp: links.gbp ? dash?.gbp ?? null : null, coverage: coverage.get(store.id) ?? {} };
  });

  // Stored rows reach the window's first day: a source that stops before it has nothing here.
  const hasRows = (kinds: CoverageKind[]) => read.loaded.some((l) => kinds.includes(l.kind) && l.through >= win.currentStart);
  const tile = (key: HeadlineKey, kinds: CoverageKind[], current: number, prior: number): Tile[] => {
    if (!hasRows(kinds) || (kinds.includes("gbp") && !read.gbp?.hasData)) return [];
    const covered = kinds.every((k) => read.coverage[k] === true);
    return [{ key, value: current, prev: covered && prior > 0 ? prior : null }];
  };

  const { kpis } = read;
  const all: Record<HeadlineKey, Tile[]> = {
    calls: links.gbp ? tile("calls", ["gbp"], read.gbp?.summary.current.calls ?? 0, read.gbp?.summary.prior.calls ?? 0) : [],
    leads: leadKinds.length ? tile("leads", leadKinds, kpis.leads.current, kpis.leads.prior) : [],
    gscClicks: links.gsc ? tile("gscClicks", ["gsc"], kpis.gscClicks.current, kpis.gscClicks.prior) : [],
    sessions: links.ga ? tile("sessions", ["ga"], kpis.sessions.current, kpis.sessions.prior) : [],
    gbpActions: links.gbp ? tile("gbpActions", ["gbp"], kpis.gbpActions.current, kpis.gbpActions.prior) : [],
  };
  return ORDER.flatMap((k) => all[k]);
}
