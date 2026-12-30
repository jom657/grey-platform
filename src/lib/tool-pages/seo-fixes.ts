// SEO Fixes tool page data. `loadSeoFixesPage` reads one agency through tenantDb(agencyId) and is what
// the portal page shows; `seoFixesCounts` is the team overview's cross-agency reader (unscoped prisma)
// and must never be imported by portal code. Enrolment is SeoFixConfig.enabled (on by default): every
// ACTIVE client is listed. The only catalog read is the seo-autopilot Automation's next run.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { DEFAULT_CAP, SEO_AUTOPILOT_KEY } from "@/lib/seo-autopilot/constants";
import { fixRowOf, type FixRow } from "@/lib/seo-autopilot/fix-actions";
import { loadSeoInsights, type SeoInsights } from "./seo-insights";
import {
  PAGE_SIZE,
  allRows,
  sortClientRows,
  type Paged,
  type ToolClientRow,
  type ToolCounts,
  type ToolStatus,
  type ToolTab,
} from "./types";

export type SeoClientToolRow = ToolClientRow & { enabled: boolean; cap: number };

export type SeoFixesPageData = {
  counts: { review: number; clients: number; history: number };
  review?: Paged<FixRow>;
  clients?: Paged<SeoClientToolRow>;
  history?: Paged<FixRow>;
  /** Only on the clients tab. */
  insights?: SeoInsights;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The delegate calls the client rows make; both `prisma` and `tenantDb(agencyId)` fit. */
type Reader = {
  seoFixConfig: { findMany(args: any): Promise<any[]> };
  seoScan: { findMany(args: any): Promise<any[]> };
  clientDataSource: { findMany(args: any): Promise<any[]> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

type Client = { id: string; businessName: string };

const HISTORY = ["DONE", "SKIPPED"] as ("DONE" | "SKIPPED")[];
const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const clampTo = (page: number, total: number) => {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return { page: Math.min(Math.max(1, Math.floor(page) || 1), pages), pages };
};

/** The setup fix: the client's Setup tab, where Search Console is connected. */
export const seoSetupHref = (clientAccountId: string) => `/portal/clients/${clientAccountId}?tab=setup`;

/** When the weekly scan runs next (null when it doesn't run for this agency's plan). */
async function nextWeeklyRun(automationOn: boolean): Promise<string | null> {
  if (!automationOn) return null;
  const a = await prisma.automation.findUnique({ where: { key: SEO_AUTOPILOT_KEY }, select: { enabled: true, nextRunAt: true } });
  return a?.enabled ? iso(a.nextRunAt) : null;
}

/** One row per client: status, fix link, last scan / next weekly run and the cap (tool-pages plan, Task 8). */
async function clientRows(
  db: Reader,
  clients: Client[],
  opts: { rawErrors: boolean; next: string | null },
): Promise<SeoClientToolRow[]> {
  if (clients.length === 0) return [];
  const inIds = { clientAccountId: { in: clients.map((c) => c.id) } };
  const [configs, scans, sources] = await Promise.all([
    db.seoFixConfig.findMany({ where: inIds, select: { clientAccountId: true, enabled: true, cap: true, lastScanAt: true } }),
    // The latest scan per client.
    db.seoScan.findMany({
      where: { ...inIds, kind: "SCAN" },
      orderBy: { startedAt: "desc" },
      distinct: ["clientAccountId"],
      select: { clientAccountId: true, status: true, message: true },
    }),
    db.clientDataSource.findMany({
      where: { ...inIds, service: "GOOGLE_GSC" },
      select: { clientAccountId: true, ids: { select: { active: true, releasedAt: true } } },
    }),
  ]);
  const cfgBy = new Map(configs.map((c) => [c.clientAccountId as string, c]));
  const scanBy = new Map(scans.map((s) => [s.clientAccountId as string, s]));
  const hasGsc = new Set(
    sources
      .filter((s) => (s.ids as { active: boolean; releasedAt: Date | null }[]).some((i) => i.active && !i.releasedAt))
      .map((s) => s.clientAccountId as string),
  );

  const rows = clients.map((c): SeoClientToolRow => {
    const cfg = cfgBy.get(c.id);
    const scan = scanBy.get(c.id);
    const enabled = cfg?.enabled !== false;
    const cap = cfg?.cap ?? DEFAULT_CAP;
    // A switched-off client is just off, like the other tools' off rows: no setup or problem on it.
    let status: ToolStatus = enabled ? "on" : "off";
    let problem: string | null = null;
    let fixHref: string | null = null;
    if (!enabled) {
      // off
    } else if (!hasGsc.has(c.id)) {
      status = "setup";
      problem = "Connect this client's Search Console";
      fixHref = seoSetupHref(c.id);
    } else if (scan?.status === "FAILED") {
      status = "problem";
      // The scan message can be a raw provider error: the team only.
      problem = opts.rawErrors && scan.message ? `The last scan failed: ${scan.message}` : "The last scan failed";
    }
    return {
      clientAccountId: c.id,
      businessName: c.businessName,
      status,
      problem,
      fixHref,
      last: iso(cfg?.lastScanAt),
      next: status === "on" || status === "problem" ? opts.next : null,
      mode: `Up to ${cap} ${cap === 1 ? "fix" : "fixes"} a week`,
      enabled,
      cap,
    };
  });
  return sortClientRows(rows) as SeoClientToolRow[];
}

export async function loadSeoFixesPage(
  agencyId: string,
  tab: ToolTab,
  page: number,
  opts: { rawErrors: boolean; automationOn: boolean },
): Promise<SeoFixesPageData> {
  const db = tenantDb(agencyId);
  const clients: Client[] = await db.clientAccount.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, businessName: true },
    orderBy: { businessName: "asc" },
  });
  const nameOf = new Map(clients.map((c) => [c.id, c.businessName]));
  const inIds = { clientAccountId: { in: clients.map((c) => c.id) } };
  const open = { ...inIds, status: "OPEN" as const };
  const done = { ...inIds, status: { in: HISTORY } };
  const [review, history] = await Promise.all([db.seoFix.count({ where: open }), db.seoFix.count({ where: done })]);
  const data: SeoFixesPageData = { counts: { review, clients: clients.length, history } };

  if (tab === "clients") {
    const [rows, insights] = await Promise.all([
      nextWeeklyRun(opts.automationOn).then((next) => clientRows(db, clients, { rawErrors: opts.rawErrors, next })),
      loadSeoInsights(db, clients, new Date()),
    ]);
    data.clients = allRows(rows) as Paged<SeoClientToolRow>;
    data.insights = insights;
  }

  if (tab === "review" || tab === "history") {
    const total = tab === "review" ? review : history;
    const p = clampTo(page, total);
    const fixes = await db.seoFix.findMany({
      where: tab === "review" ? open : done,
      // The team's order: biggest expected gain first; history by the last change.
      orderBy: tab === "review" ? [{ expectedGain: "desc" }, { createdAt: "desc" }] : [{ updatedAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    const paged = { items: fixes.map((f) => fixRowOf(f, nameOf.get(f.clientAccountId) ?? "")), page: p.page, pages: p.pages, total };
    if (tab === "review") data.review = paged;
    else data.history = paged;
  }

  return data;
}

/**
 * Team overview: per agency with `tool:seo-fixes` on, how many ACTIVE clients are on / need setup /
 * have a problem, and how many fixes wait for review. Unscoped (prisma); never import this from portal code.
 */
export async function seoFixesCounts(agencyIds: string[] | "all"): Promise<ToolCounts[]> {
  const agencies = await prisma.agency.findMany({
    where: { features: { has: "tool:seo-fixes" }, ...(agencyIds === "all" ? {} : { id: { in: agencyIds } }) },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  const agencyIdList = agencies.map((a) => a.id);
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", agencyId: { in: agencyIdList } },
    select: { id: true, businessName: true, agencyId: true },
  });
  const agencyOf = new Map(clients.map((c) => [c.id, c.agencyId]));
  const [rows, open] = await Promise.all([
    clientRows(prisma as unknown as Reader, clients, { rawErrors: true, next: null }),
    prisma.seoFix.groupBy({
      by: ["clientAccountId"],
      where: { clientAccountId: { in: clients.map((c) => c.id) }, status: "OPEN" },
      _count: { _all: true },
    }),
  ]);
  const out = new Map<string, ToolCounts>(agencyIdList.map((id) => [id, { agencyId: id, on: 0, setup: 0, problem: 0, review: 0 }]));
  for (const r of rows) {
    const c = out.get(agencyOf.get(r.clientAccountId)!);
    if (c && r.status !== "off") c[r.status] += 1;
  }
  for (const g of open) {
    const c = out.get(agencyOf.get(g.clientAccountId)!);
    if (c) c.review += g._count._all;
  }
  return [...out.values()];
}
