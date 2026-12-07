// Data for the agency client board (spec §5.2). Portal-reachable: the client
// list goes through tenantDb(agencyId), never @/lib/prisma. Cost: one client
// query, one checkClientLogins batch per service (4, only for clients with an
// active id), and one analytics home call. checkClientLogins is the one login
// resolver and does a few queries per batch; it also runs a per-client check
// for clients with their own login or a pinned source, so the query count is
// not constant in the number of clients. Access column: one ClientAccessItem query (tenantDb) for
// all the clients, one open-link lookup (clientsWithOpenAccessLink, agency-scoped) and one read of
// the agency's offered items (rows for items no longer offered are left out).
import { tenantDb } from "@/lib/tenant/db";
import { clientsWithOpenAccessLink } from "@/lib/client-access/links";
import { accessSummary } from "@/lib/client-access/items";
import { offeredAccessItems } from "@/lib/client-access/targets";
import { ITEM_SERVICE, type AccessItemKey, type AccessState } from "@/lib/client-access/types";
import { checkClientLogins } from "@/lib/platform/client-login";
import { getPortalAnalyticsHome } from "@/lib/portal/analytics";
import { readyDraftClientIds } from "@/lib/reports/monthly/store";
import { lastMonths } from "@/lib/reports/months";

export type ServiceKey = "GOOGLE_GBP" | "GOOGLE_GSC" | "GOOGLE_GA" | "GOOGLE_ADS";
export type CellState = "linked" | "not_linked" | "connect_login" | "pick_site" | "not_used";
/** The client access page (spec "The agency side"): DONE rows over offered rows (skipped/off excluded). */
export type BoardAccess = { done: number; offered: number; state: "none" | "partial" | "done" | "no_link" };
export type BoardRow = {
  clientAccountId: string;
  businessName: string;
  website: string | null;
  cells: Record<ServiceKey, CellState>;
  setup: "full" | "partial" | "none";
  searchClicks30d: number | null;
  nextReport: string | null; // ISO date
  access: BoardAccess;
  /** Last month's report is a draft waiting to be published ("Report ready"). */
  reportReady: boolean;
};
export type NeedsYou = {
  clientAccountId: string | null;
  /** The account the action is about (the client page opens on it); null for whole-agency items. */
  service: ServiceKey | null;
  text: string;
  action: "connect_login" | "pick_site" | "link" | "review_reports";
  /** "access": the item is about the client access page; the link opens the client page's Access panel. */
  anchor?: "access";
};
export type AgencyBoard = {
  rows: BoardRow[];
  counts: { full: number; partial: number; none: number };
  needsYou: NeedsYou[];
  reportsDue7d: number;
};

const SERVICES: ServiceKey[] = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS"];
const SETUP_SERVICES: ServiceKey[] = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA"];
export const SERVICE_LABEL: Record<ServiceKey, string> = {
  GOOGLE_GBP: "Business Profile",
  GOOGLE_GSC: "Search Console",
  GOOGLE_GA: "Analytics",
  GOOGLE_ADS: "Ads",
};
const MAX_CLIENT_ITEMS = 5;

/** The client's accounts still to link (setup order), for Needs you and the setup checklist. */
export function unlinkedServices(row: Pick<BoardRow, "cells">): ServiceKey[] {
  return SERVICES.filter((s) => row.cells[s] === "not_linked");
}

/** "Search Console", "Search Console and Analytics", "A, B and C". */
export function joinLabels(services: ServiceKey[]): string {
  const l = services.map((s) => SERVICE_LABEL[s]);
  return l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`;
}
const DAY_MS = 86_400_000;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
function iso(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

/** The next day (today included) the monthly report goes out; a day past the month's end clamps to its last day. */
export function nextReportDate(reportDay: number | null, today: Date): string | null {
  if (reportDay == null) return null;
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const thisMonth = Math.min(reportDay, daysInMonth(y, m));
  if (thisMonth >= today.getUTCDate()) return iso(y, m, thisMonth);
  const ny = m === 11 ? y + 1 : y;
  const nm = (m + 1) % 12;
  return iso(ny, nm, Math.min(reportDay, daysInMonth(ny, nm)));
}

export function cellState(input: {
  unused: boolean;
  hasActiveId: boolean;
  released: boolean;
  loginOk: boolean | null;
  service: ServiceKey;
}): CellState {
  if (input.unused) return "not_used";
  if (input.hasActiveId) return input.loginOk === false ? "connect_login" : "linked";
  if (input.service === "GOOGLE_ADS") return "not_used";
  return input.released ? "pick_site" : "not_linked";
}

/** The board's Access cell. All done wins; otherwise no open link reads "no_link". */
export function boardAccess(states: AccessState[], hasLink: boolean): BoardAccess {
  const { done, offered } = accessSummary(states.map((state) => ({ state })));
  const state: BoardAccess["state"] =
    offered > 0 && done === offered ? "done" : !hasLink ? "no_link" : done > 0 ? "partial" : "none";
  return { done, offered, state };
}

function setupOf(cells: Record<ServiceKey, CellState>): BoardRow["setup"] {
  const states = SETUP_SERVICES.map((s) => cells[s]);
  if (states.every((c) => c === "linked" || c === "not_used")) return "full";
  return states.some((c) => c === "linked") ? "partial" : "none";
}

export async function getAgencyBoard(agencyId: string, today: Date = new Date()): Promise<AgencyBoard> {
  const db = tenantDb(agencyId);
  const clients = await db.clientAccount.findMany({
    where: { status: "ACTIVE" },
    orderBy: { businessName: "asc" },
    select: {
      id: true,
      businessName: true,
      website: true,
      unusedServices: true,
      reportDay: true,
      dataSources: {
        select: { service: true, ids: { select: { active: true, releasedAt: true } } },
      },
    },
  });

  const idsByService = new Map<ServiceKey, string[]>();
  for (const s of SERVICES) idsByService.set(s, []);
  type Src = { service: string; ids: { active: boolean; releasedAt: Date | null }[] };
  const sourceOf = (c: { dataSources: Src[] }, s: ServiceKey) => c.dataSources.find((d) => d.service === s);
  const hasActive = (src?: Src) => !!src?.ids.some((i) => i.active && !i.releasedAt);
  for (const c of clients) {
    for (const s of SERVICES) if (hasActive(sourceOf(c, s))) idsByService.get(s)!.push(c.id);
  }

  const clientIds = clients.map((c) => c.id);
  const [logins, analytics, accessRows, openLinks, offered, ready] = await Promise.all([
    Promise.all(
      SERVICES.map(async (s) => {
        const ids = idsByService.get(s)!;
        return ids.length ? await checkClientLogins(ids, s) : new Map();
      }),
    ),
    getPortalAnalyticsHome(agencyId, "30d").catch(() => null),
    db.clientAccessItem.findMany({
      where: { clientAccountId: { in: clientIds } },
      select: { clientAccountId: true, item: true, state: true },
    }) as Promise<{ clientAccountId: string; item: string; state: string }[]>,
    clientsWithOpenAccessLink(agencyId, clientIds),
    // A failed read leaves the rows unfiltered rather than failing the board.
    offeredAccessItems(agencyId).catch(() => null),
    readyDraftClientIds(agencyId, clientIds, lastMonths(today)[0]).catch(() => new Set<string>()),
  ]);
  const offeredSet = offered ? new Set<string>(offered) : null;
  const accessByClient = new Map<string, { item: string; state: AccessState }[]>();
  for (const a of accessRows) {
    if (offeredSet && !offeredSet.has(a.item)) continue;
    const list = accessByClient.get(a.clientAccountId) ?? [];
    list.push({ item: a.item, state: a.state as AccessState });
    accessByClient.set(a.clientAccountId, list);
  }
  const loginFor = (s: ServiceKey) => logins[SERVICES.indexOf(s)];
  const headlines = analytics && analytics.state === "ready" ? analytics.headlines : {};

  const rows: BoardRow[] = clients.map((c) => {
    const cells = {} as Record<ServiceKey, CellState>;
    for (const s of SERVICES) {
      const src = sourceOf(c, s);
      const active = hasActive(src);
      const check = loginFor(s).get(c.id);
      cells[s] = cellState({
        unused: c.unusedServices.includes(s),
        hasActiveId: active,
        released: !active && !!src?.ids.some((i) => i.releasedAt),
        loginOk: active && check ? check.ok : null,
        service: s,
      });
    }
    return {
      clientAccountId: c.id,
      businessName: c.businessName,
      website: c.website,
      cells,
      setup: setupOf(cells),
      searchClicks30d: headlines[c.id]?.gscClicks ?? null,
      nextReport: nextReportDate(c.reportDay, today),
      access: boardAccess((accessByClient.get(c.id) ?? []).map((a) => a.state), openLinks.has(c.id)),
      reportReady: ready.has(c.id),
    };
  });

  const counts = { full: 0, partial: 0, none: 0 };
  for (const r of rows) counts[r.setup]++;

  const todayMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const reportsDue7d = rows.filter((r) => {
    if (!r.nextReport) return false;
    const diff = (Date.parse(r.nextReport) - todayMs) / DAY_MS;
    return diff >= 0 && diff <= 7;
  }).length;

  const items: { rank: number; item: NeedsYou }[] = [];
  for (const r of rows) {
    const broken = SETUP_SERVICES.concat("GOOGLE_ADS").find((s) => r.cells[s] === "connect_login");
    const pick = SERVICES.find((s) => r.cells[s] === "pick_site");
    const unlinked = unlinkedServices(r);
    const id = r.clientAccountId;
    // At most one entry per (client, state): two rows to pick read as one line.
    const seen = new Set<AccessState>();
    for (const a of accessByClient.get(id) ?? []) {
      if (a.state !== "INVITE_PENDING" && a.state !== "NEEDS_PICK") continue;
      if (seen.has(a.state)) continue;
      seen.add(a.state);
      const service = a.item in ITEM_SERVICE ? ITEM_SERVICE[a.item as Exclude<AccessItemKey, "WORDPRESS">] : null;
      if (a.state === "INVITE_PENDING") {
        items.push({ rank: 2, item: { clientAccountId: id, service, anchor: "access", action: "link", text: `Accept the Business Profile invite for ${r.businessName}` } });
      } else if (a.state === "NEEDS_PICK") {
        items.push({ rank: 2, item: { clientAccountId: id, service, anchor: "access", action: "link", text: `Pick the property for ${r.businessName}` } });
      }
    }
    if (broken) {
      items.push({ rank: 0, item: { clientAccountId: id, service: broken, action: "connect_login", text: `${r.businessName}: its ${SERVICE_LABEL[broken]} login isn't working.` } });
    } else if (pick) {
      items.push({ rank: 1, item: { clientAccountId: id, service: pick, action: "pick_site", text: `${r.businessName}: pick the ${SERVICE_LABEL[pick]} site.` } });
    } else if (r.setup === "none") {
      items.push({ rank: 3, item: { clientAccountId: id, service: unlinked[0] ?? null, action: "link", text: `${r.businessName}: nothing linked yet.` } });
    } else if (unlinked.length) {
      items.push({ rank: 4, item: { clientAccountId: id, service: unlinked[0], action: "link", text: `${r.businessName}: link ${joinLabels(unlinked)}.` } });
    }
  }
  items.sort((a, b) => a.rank - b.rank); // stable: name order within a rank
  const needsYou = items.slice(0, MAX_CLIENT_ITEMS).map((i) => i.item);
  if (reportsDue7d > 0) {
    needsYou.push({
      clientAccountId: null,
      service: null,
      action: "review_reports",
      text: `${reportsDue7d} monthly ${reportsDue7d === 1 ? "report goes" : "reports go"} out this week.`,
    });
  }

  return { rows, counts, needsYou, reportsDue7d };
}
