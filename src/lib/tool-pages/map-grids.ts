// Map grids tool page data. `loadMapGridsPage` reads one agency through tenantDb(agencyId) and is what
// the portal page shows; `mapGridsCounts` is the team overview's cross-agency reader (unscoped prisma)
// and must never be imported by portal code. The page has no "To review" tab (counts.review is null
// in the shell). Only PLATFORM scans are listed: imported SEO Utils snapshots have no grid of their own.
// The stored scan error can be raw provider text: only a team viewer (`rawErrors`) sees it.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { NEUTRAL_SCAN_ERROR } from "@/lib/map-grids/read";
import { loadMapInsights, type MapInsights } from "./map-insights";
import {
  PAGE_SIZE,
  allRows,
  sortClientRows,
  type Paged,
  type ToolClientRow,
  type ToolCounts,
  type ToolStatus,
} from "./types";

export type MapGridsTab = "clients" | "history";

export type MapGridRunRow = {
  runId: string;
  clientAccountId: string;
  businessName: string;
  gridLabel: string;
  status: "DONE" | "FAILED";
  /** ISO time of the scan. */
  ranAt: string;
  /** Plain text for agency users; the stored error only for the team. */
  error: string | null;
};

export type MapGridsPageData = {
  /** `review` is always null here: the page has no To review tab. */
  counts: { review: null; clients: number; history: number };
  clients?: Paged<ToolClientRow>;
  history?: Paged<MapGridRunRow>;
  /** Only on the clients tab. */
  insights?: MapInsights;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The delegate calls the rows make; both `prisma` and `tenantDb(agencyId)` fit. */
type Reader = {
  mapGrid: { findMany(args: any): Promise<any[]> };
  mapGridRun: { findMany(args: any): Promise<any[]> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

type Client = { id: string; businessName: string };

const FINISHED = ["DONE", "FAILED"] as ("DONE" | "FAILED")[];
const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const clampTo = (page: number, total: number) => {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return { page: Math.min(Math.max(1, Math.floor(page) || 1), pages), pages };
};
const latest = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);
const earliest = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b);

type GridInfo = { id: string; clientAccountId: string; label: string; active: boolean; nextRunAt: Date | null; geometryVersion: number; keywords: string[] };

/** Every grid of these clients (a few columns only), one query. */
function loadGrids(db: Reader, clients: Client[]): Promise<GridInfo[]> {
  if (clients.length === 0) return Promise.resolve([]);
  return db.mapGrid.findMany({
    where: { clientAccountId: { in: clients.map((c) => c.id) } },
    select: { id: true, clientAccountId: true, label: true, active: true, nextRunAt: true, geometryVersion: true, keywords: true },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * One row per client: setup when it has no grid, problem when an active grid's latest finished scan
 * failed, else on (or off when every grid is paused). Last = newest scan, next = earliest next run.
 */
async function clientRows(
  db: Reader,
  clients: Client[],
  grids: GridInfo[],
  opts: { rawErrors: boolean },
): Promise<ToolClientRow[]> {
  if (clients.length === 0) return [];
  // The latest finished scan per grid.
  const runs: { gridId: string; status: string; ranAt: Date; error: string | null }[] =
    grids.length === 0
      ? []
      : await db.mapGridRun.findMany({
          where: { gridId: { in: grids.map((g) => g.id) }, source: "PLATFORM", status: { in: FINISHED } },
          orderBy: { ranAt: "desc" },
          distinct: ["gridId"],
          select: { gridId: true, status: true, ranAt: true, error: true },
        });
  const runBy = new Map(runs.map((r) => [r.gridId, r]));
  const gridsBy = new Map<string, GridInfo[]>();
  for (const g of grids) gridsBy.set(g.clientAccountId, [...(gridsBy.get(g.clientAccountId) ?? []), g]);

  const rows = clients.map((c): ToolClientRow => {
    const mine = gridsBy.get(c.id) ?? [];
    const active = mine.filter((g) => g.active);
    let last: string | null = null;
    let next: string | null = null;
    for (const g of mine) last = latest(last, iso(runBy.get(g.id)?.ranAt));
    for (const g of active) next = earliest(next, iso(g.nextRunAt));
    const failed = active.map((g) => runBy.get(g.id)).find((r) => r?.status === "FAILED");

    let status: ToolStatus = "on";
    let problem: string | null = null;
    if (mine.length === 0) status = "setup";
    else if (failed) {
      status = "problem";
      problem = opts.rawErrors && failed.error ? `The last scan failed: ${failed.error}` : NEUTRAL_SCAN_ERROR;
    } else if (active.length === 0) status = "off";
    return {
      clientAccountId: c.id,
      businessName: c.businessName,
      status,
      problem,
      fixHref: null,
      last,
      next: status === "on" || status === "problem" ? next : null,
      mode: mine.length === 0 ? "No grids yet" : `${mine.length} ${mine.length === 1 ? "grid" : "grids"}`,
    };
  });
  return sortClientRows(rows);
}

export async function loadMapGridsPage(
  agencyId: string,
  tab: MapGridsTab,
  page: number,
  opts: { rawErrors: boolean },
): Promise<MapGridsPageData> {
  const db = tenantDb(agencyId);
  const clients: Client[] = await db.clientAccount.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, businessName: true },
    orderBy: { businessName: "asc" },
  });
  const grids = await loadGrids(db, clients);
  const done = {
    gridId: { in: grids.map((g) => g.id) },
    source: "PLATFORM" as const,
    status: { in: FINISHED },
  };
  const history = grids.length === 0 ? 0 : await db.mapGridRun.count({ where: done });
  const data: MapGridsPageData = { counts: { review: null, clients: clients.length, history } };

  if (tab === "clients") {
    const [rows, insights] = await Promise.all([clientRows(db, clients, grids, opts), loadMapInsights(db, grids)]);
    data.clients = allRows(rows);
    data.insights = insights;
  }

  if (tab === "history") {
    const p = clampTo(page, history);
    const runs: { id: string; gridId: string; status: "DONE" | "FAILED"; ranAt: Date; error: string | null }[] =
      history === 0
        ? []
        : // gridId is set on every PLATFORM scan (the filter above is on it).
          await db.mapGridRun.findMany({
            where: done,
            orderBy: { ranAt: "desc" },
            skip: (p.page - 1) * PAGE_SIZE,
            take: PAGE_SIZE,
            // No points or competitors: the list only needs the outcome.
            select: { id: true, gridId: true, status: true, ranAt: true, error: true },
          }) as never;
    const gridOf = new Map(grids.map((g) => [g.id, g]));
    const nameOf = new Map(clients.map((c) => [c.id, c.businessName]));
    const items = runs.map((r): MapGridRunRow => {
      const g = gridOf.get(r.gridId);
      return {
        runId: r.id,
        clientAccountId: g?.clientAccountId ?? "",
        businessName: nameOf.get(g?.clientAccountId ?? "") ?? "",
        gridLabel: g?.label ?? "",
        status: r.status,
        ranAt: r.ranAt.toISOString(),
        error: r.status === "FAILED" ? (opts.rawErrors && r.error ? r.error : NEUTRAL_SCAN_ERROR) : null,
      };
    });
    data.history = { items, page: p.page, pages: p.pages, total: history };
  }

  return data;
}

/**
 * Team overview: per agency with `tool:map-grids` on, how many ACTIVE clients are on / need setup /
 * have a problem (`review` is always 0). Unscoped (prisma); never import this from portal code.
 */
export async function mapGridsCounts(agencyIds: string[] | "all"): Promise<ToolCounts[]> {
  const agencies = await prisma.agency.findMany({
    where: { features: { has: "tool:map-grids" }, ...(agencyIds === "all" ? {} : { id: { in: agencyIds } }) },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  const agencyIdList = agencies.map((a) => a.id);
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", agencyId: { in: agencyIdList } },
    select: { id: true, businessName: true, agencyId: true },
  });
  const agencyOf = new Map(clients.map((c) => [c.id, c.agencyId]));
  const reader = prisma as unknown as Reader;
  const grids = await loadGrids(reader, clients);
  const rows = await clientRows(reader, clients, grids, { rawErrors: true });
  const out = new Map<string, ToolCounts>(agencyIdList.map((id) => [id, { agencyId: id, on: 0, setup: 0, problem: 0, review: 0 }]));
  for (const r of rows) {
    const c = out.get(agencyOf.get(r.clientAccountId)!);
    if (c && r.status !== "off") c[r.status] += 1;
  }
  return [...out.values()];
}
