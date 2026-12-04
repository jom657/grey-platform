// The data behind the client report page (/r/[token]). Reads one client's month through the
// analytics store readers and tenantDb(agencyId); the agency id comes from the link row.
// A source that isn't connected, or has nothing for the month, is null with a reason, never 0.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { parseAccentColor } from "@/lib/agencies/accent";
import { listReportNotes } from "@/lib/reports/notes";
import { loadPortalStoreClients, withoutHighLevel } from "@/lib/portal/analytics";
import { platformLinks, readKpis, readSearchAndProfile, readWeeklyQueryPositions, storeAccessFor, withStore } from "@/lib/analytics-store/read";
import { buildRankings, readAiVisibility, readMapGrid, type AiVisibility, type MapGrid, type Rankings } from "@/lib/reports/sections";
import type { WindowRange } from "@/lib/analytics/types";

export const DEFAULT_ACCENT = "#334155";
const MAX_LOOKBACK_MONTHS = 18;

export type ClientReport = {
  client: { name: string };
  agency: { brandName: string; logoUrl: string | null; accent: string };
  month: string;
  months: string[];
  hero: {
    beforeAfter: { from: number; to: number; fromMonth: string } | null;
    calls: { value: number; prev: number | null } | null;
    third: { label: string; value: number; prev: number | null } | null;
  };
  kpis: { key: "gscClicks" | "sessions" | "gbpActions"; label: string; value: number | null; prev: number | null; reason?: string }[];
  topSearches: { query: string; clicks: number; position: number; positionChange: number | null }[];
  rankings: Rankings | null;
  mapGrid: MapGrid | null;
  aiVisibility: AiVisibility | null;
  notes: { body: string; createdAt: string }[];
  empty: boolean;
};

// ── Months ───────────────────────────────────────────────────────────────────

const ym = (y: number, m0: number) => {
  const d = new Date(Date.UTC(y, m0, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthStart = (month: string) => `${month}-01`;
const shiftMonth = (month: string, n: number) => ym(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n);

/** The last 12 complete months, newest first (the running month is partial, so it isn't offered). */
export function lastMonths(now: Date = new Date()): string[] {
  const latest = ym(now.getUTCFullYear(), now.getUTCMonth() - 1);
  return Array.from({ length: 12 }, (_, i) => shiftMonth(latest, -i));
}

/** The requested month when it is one of `months`, else the latest. */
export function pickMonth(param: unknown, months: string[]): string {
  return typeof param === "string" && months.includes(param) ? param : months[0];
}

const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** One calendar month, compared with the previous calendar month (not "the same number of days before"). */
function monthWindow(month: string): WindowRange {
  const currentStart = monthStart(month);
  const currentEnd = monthStart(shiftMonth(month, 1));
  return { currentStart, currentEnd, priorStart: monthStart(shiftMonth(month, -1)), priorEnd: currentStart, days: dayDiff(currentStart, currentEnd) };
}

/** From the first day of `startMonth` to the end of `endMonth` (the prior window is unused here). */
function historyWindow(startMonth: string, endMonth: string): WindowRange {
  const currentStart = monthStart(startMonth);
  const currentEnd = monthStart(shiftMonth(endMonth, 1));
  const days = dayDiff(currentStart, currentEnd);
  const priorStart = new Date(Date.parse(currentStart) - days * 86_400_000).toISOString().slice(0, 10);
  return { currentStart, currentEnd, priorStart, priorEnd: currentStart, days };
}

// ── Report ───────────────────────────────────────────────────────────────────

const NO_DATA = "No data for this month yet";

const LOAD_FAILED = "Couldn't load this month";

function cell(connected: boolean, notConnected: string, cur: number, prior: number, hasData = true, failed = false) {
  if (connected && failed) return { value: null, prev: null, reason: LOAD_FAILED };
  if (!connected) return { value: null, prev: null, reason: notConnected };
  if (!hasData) return { value: null, prev: null, reason: "No recent data yet" };
  if (cur === 0 && prior === 0) return { value: null, prev: null, reason: NO_DATA };
  return { value: cur, prev: prior > 0 ? prior : null };
}

export async function getClientReport(
  agencyId: string,
  clientAccountId: string,
  month: string,
  now: Date = new Date(),
): Promise<ClientReport> {
  const months = lastMonths(now);
  const selected = pickMonth(month, months);

  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { businessName: true } });
  if (!client) throw new Error("Report not found");
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { brandName: true, logoUrl: true, accentColor: true } });
  if (!agency) throw new Error("Report not found");
  let accent = DEFAULT_ACCENT;
  try {
    accent = parseAccentColor(agency.accentColor) ?? DEFAULT_ACCENT;
  } catch {
    // A malformed stored colour falls back to the neutral one.
  }

  const noteRows = await listReportNotes(agencyId, clientAccountId, selected);
  const notes = noteRows.map((n) => ({ body: n.body, createdAt: n.createdAt.toISOString() }));

  const store = (await loadPortalStoreClients(agencyId, { clientId: clientAccountId }))?.find((c) => c.id === clientAccountId) ?? null;
  const links = store ? platformLinks(store) : { gsc: false, ga: false, gbp: false };

  let read: Awaited<ReturnType<typeof readMonth>> | null = null;
  if (store) {
    try {
      read = await readMonth(store, selected);
    } catch (err) {
      console.error("[client-report] store read failed:", err instanceof Error ? err.message : "error");
    }
  }

  const failed = !!store && !read;
  const gscCell = cell(links.gsc, "Search Console isn't connected", read?.kpis.gscClicks.current ?? 0, read?.kpis.gscClicks.prior ?? 0, true, failed);
  const gaCell = cell(links.ga, "Google Analytics isn't connected", read?.kpis.sessions.current ?? 0, read?.kpis.sessions.prior ?? 0, true, failed);
  const gbpCell = cell(
    links.gbp,
    "Business Profile isn't connected",
    read?.kpis.gbpActions.current ?? 0,
    read?.kpis.gbpActions.prior ?? 0,
    read?.kpis.gbpActions.hasData ?? false,
    failed,
  );
  const kpis: ClientReport["kpis"] = [
    { key: "gscClicks", label: "Search clicks", ...gscCell },
    { key: "sessions", label: "Website sessions", ...gaCell },
    { key: "gbpActions", label: "Profile actions", ...gbpCell },
  ];

  const calls = read?.gbp?.summary.current.calls ?? 0;
  const callsPrev = read?.gbp?.summary.prior.calls ?? 0;
  const topSearches = (gscCell.value !== null ? read?.gsc?.topQueries ?? [] : []).slice(0, 10).map((r) => ({
    query: r.query,
    clicks: r.clicks,
    position: r.position,
    positionChange: r.positionPrior === null ? null : Math.round((r.positionPrior - r.position) * 10) / 10,
  }));

  const section = async <T,>(name: string, fn: () => Promise<T | null>): Promise<T | null> => {
    try {
      return await fn();
    } catch (err) {
      console.error(`[client-report] ${name} failed:`, err instanceof Error ? err.message : "error");
      return null;
    }
  };
  const [rankings, mapGrid, aiVisibility] = await Promise.all([
    section("rankings", async () => {
      if (!store || !links.gsc) return null;
      const win = monthWindow(selected);
      const r = await withStore(storeAccessFor([store], { team: false }), (q) => readWeeklyQueryPositions(q, withoutHighLevel(store), win));
      return buildRankings(r.tracked, r.rows, Math.floor(win.days / 7));
    }),
    section("map grid", () => (store ? readMapGrid(clientAccountId) : Promise.resolve(null))),
    section("ai visibility", () => (store ? readAiVisibility(store.clientKey, now) : Promise.resolve(null))),
  ]);

  return {
    client: { name: client.businessName },
    agency: { brandName: agency.brandName, logoUrl: agency.logoUrl, accent },
    month: selected,
    months,
    hero: {
      beforeAfter:
        read?.firstFull && gscCell.value !== null && read.firstFull.month !== selected
          ? { from: read.firstFull.clicks, to: gscCell.value, fromMonth: read.firstFull.month }
          : null,
      calls: gbpCell.value !== null && (calls > 0 || callsPrev > 0) ? { value: calls, prev: callsPrev > 0 ? callsPrev : null } : null,
      third: gaCell.value !== null ? { label: "Website sessions", value: gaCell.value, prev: gaCell.prev } : null,
    },
    kpis,
    topSearches,
    rankings,
    mapGrid,
    aiVisibility,
    notes,
    empty: kpis.every((k) => k.value === null),
  };
}

async function readMonth(store: Parameters<typeof withoutHighLevel>[0], month: string) {
  const readable = withoutHighLevel(store);
  const links = platformLinks(store);
  const win = monthWindow(month);
  const history = historyWindow(shiftMonth(month, -MAX_LOOKBACK_MONTHS), month);
  return withStore(storeAccessFor([store], { team: false }), async (q) => {
    const [kpis, search, hist] = await Promise.all([
      readKpis(q, [readable], win),
      links.gsc || links.gbp ? readSearchAndProfile(q, readable, win) : Promise.resolve(null),
      links.gsc ? readSearchAndProfile(q, readable, history) : Promise.resolve(null),
    ]);
    return { kpis, gsc: links.gsc ? search?.gsc ?? null : null, gbp: links.gbp ? search?.gbp ?? null : null, firstFull: firstFullMonth(hist?.gsc?.daily ?? []) };
  });
}

/** The earliest month whose data starts on the 1st (a month that began mid-way is partial), with its clicks. */
function firstFullMonth(daily: { date: string; clicks: number; impressions: number }[]): { month: string; clicks: number } | null {
  const byMonth = new Map<string, { first: string; clicks: number }>();
  for (const d of daily) {
    if (d.clicks <= 0 && d.impressions <= 0) continue;
    const m = d.date.slice(0, 7);
    const cur = byMonth.get(m);
    if (!cur) byMonth.set(m, { first: d.date, clicks: d.clicks });
    else {
      if (d.date < cur.first) cur.first = d.date;
      cur.clicks += d.clicks;
    }
  }
  for (const m of [...byMonth.keys()].sort()) {
    const v = byMonth.get(m)!;
    if (v.first === monthStart(m)) return { month: m, clicks: v.clicks };
  }
  return null;
}
