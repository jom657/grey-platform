// Local Services Ads tool page data. LSA models are platform-only (keyed by the Ads customer id, not a
// client), so this reads them with prisma, but only for the ids of the agency's own ACTIVE clients:
// the client list comes from tenantDb(agencyId) and every LSA query is filtered by those ids.
// `lsaCounts` is the team overview's cross-agency reader and must never be imported by portal code.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { featureClientWhere } from "@/lib/agencies/features";
import { externalIdsByClient, type ClientIds } from "@/lib/platform/data-source-ids";
import { linkAllowsCalls, lsaClientRowsFor } from "@/lib/lsa/clients";
import { humanizeService } from "@/lib/lsa/format";
import { loadLsaInsights, type LsaInsights, type LsaReadiness } from "./lsa-insights";
import {
  PAGE_SIZE,
  allRows,
  mergedPage,
  sortClientRows,
  type Paged,
  type ToolClientRow,
  type ToolCounts,
  type ToolStatus,
  type ToolTab,
} from "./types";

export type LsaReviewItem = {
  leadId: string;
  lsaCustomerId: string;
  businessName: string;
  service: string | null;
  preview: string | null;
  proposal: "GOOD" | "BAD";
  reasonCategory: string | null;
  rationale: string | null;
  confidence: number | null;
  proposedAt: string | null;
};

export type LsaHistoryItem = {
  kind: "rating" | "message";
  /** The lead id for a rating, the message id for a message. */
  id: string;
  leadId: string;
  lsaCustomerId: string;
  businessName: string;
  /** "Rated GOOD", "Auto-reply", "Follow-up" or "Reply". */
  label: string;
  text: string;
  at: string;
};

export type LsaPageData = {
  counts: { review: number; clients: number; history: number };
  review?: Paged<LsaReviewItem>;
  clients?: Paged<ToolClientRow>;
  /** With `clients`: 30 days of leads and each account's details, keyed by the row's `rowKey`. */
  insights?: LsaInsights;
  history?: Paged<LsaHistoryItem>;
  /** The agency's ids without settings yet; `id` is the LSA customer id. */
  candidates: { id: string; businessName: string }[];
};

/** One linked LSA id of an ACTIVE client. */
type Account = { lsaCustomerId: string; clientAccountId: string; businessName: string };

export const LSA_PROBLEM = "Can't reach this Local Services account";
const NEXT_RUN = "Every 10 min";
const SENT_SOURCES = ["AUTO_REPLY", "FOLLOWUP", "MANUAL"] as const;
const SENT_LABEL: Record<string, string> = { AUTO_REPLY: "Auto-reply", FOLLOWUP: "Follow-up", MANUAL: "Reply" };

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** A client with more than one LSA id shows which one each row is. */
function accountsOf(byClient: ClientIds[], names: Map<string, string>): Account[] {
  return byClient.flatMap((c) =>
    c.ids.map((id) => {
      const name = names.get(c.clientAccountId) ?? "";
      return { lsaCustomerId: id, clientAccountId: c.clientAccountId, businessName: c.ids.length > 1 ? `${name} · ${id}` : name };
    }),
  );
}

const openProposals = (ids: string[]) => ({
  lsaCustomerId: { in: ids },
  ratingProposal: { not: null },
  ratingDismissedAt: null,
  feedbackSubmitted: false,
});

/** One row per id: status, fix link, last / next run and mode (definitions in the tool-pages plan, Task 5). */
async function clientRows(
  byClient: ClientIds[],
  accounts: Account[],
): Promise<{ rows: ToolClientRow[]; readiness: Map<string, LsaReadiness> }> {
  if (accounts.length === 0) return { rows: [], readiness: new Map() };
  const ids = accounts.map((a) => a.lsaCustomerId);
  const [lsaRows, configs, synced] = await Promise.all([
    lsaClientRowsFor(byClient),
    prisma.lsaAutomationConfig.findMany({
      where: { lsaCustomerId: { in: ids } },
      select: { lsaCustomerId: true, enabled: true, autoRateEnabled: true },
    }),
    prisma.lsaLead.groupBy({ by: ["lsaCustomerId"], where: { lsaCustomerId: { in: ids } }, _max: { lastSyncedAt: true } }),
  ]);
  const rowOf = new Map(lsaRows.map((r) => [r.lsaCustomerId, r]));
  const cfgOf = new Map(configs.map((c) => [c.lsaCustomerId, c]));
  const lastOf = new Map(synced.map((g) => [g.lsaCustomerId, iso(g._max.lastSyncedAt)]));

  const rows = accounts.map((a): ToolClientRow => {
    const row = rowOf.get(a.lsaCustomerId);
    const cfg = cfgOf.get(a.lsaCustomerId);
    const ready = !!row?.ready;
    const noLogin = !row?.loginKind;
    const settingsHref = `/portal/tools/lsa?tab=clients&settings=${a.lsaCustomerId}`;
    let status: ToolStatus;
    let problem: string | null = null;
    let fixHref: string | null = null;
    if (cfg?.enabled && !ready) {
      status = "problem";
      problem = LSA_PROBLEM;
      fixHref = noLogin ? "/portal/settings?tab=accounts" : null;
    } else if (!cfg || !ready) {
      status = "setup";
      fixHref = noLogin ? "/portal/settings?tab=accounts" : settingsHref;
    } else {
      status = cfg.enabled ? "on" : "off";
    }
    return {
      clientAccountId: a.clientAccountId,
      businessName: a.businessName,
      status,
      problem,
      fixHref,
      last: lastOf.get(a.lsaCustomerId) ?? null,
      next: cfg?.enabled ? NEXT_RUN : null,
      mode: "Auto-reply" + (cfg?.autoRateEnabled ? " · rates leads" : ""),
      rowKey: a.lsaCustomerId,
    };
  });
  // Only an account reached through the platform's Ads manager needs the client to accept a link.
  const readiness = new Map(
    lsaRows.map((r) => [
      r.lsaCustomerId,
      { login: r.loginKind !== null, link: r.loginKind === "GREY" ? linkAllowsCalls(r.loginKind, r.linkStatus) : null },
    ]),
  );
  return { rows: sortClientRows(rows), readiness };
}

export async function loadLsaPage(
  agencyId: string,
  tab: ToolTab,
  page: number,
  // Kept for the same shape as the other tool pages; LSA history carries no provider errors.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _opts: { rawErrors: boolean },
): Promise<LsaPageData> {
  const clients: { id: string; businessName: string }[] = await tenantDb(agencyId).clientAccount.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, businessName: true },
    orderBy: { businessName: "asc" },
  });
  const byClient = clients.length
    ? (await externalIdsByClient("GOOGLE_ADS", { id: { in: clients.map((c) => c.id) } })).filter((c) => c.agencyId === agencyId)
    : [];
  const accounts = accountsOf(byClient, new Map(clients.map((c) => [c.id, c.businessName])));
  const ids = accounts.map((a) => a.lsaCustomerId);
  const nameOf = new Map(accounts.map((a) => [a.lsaCustomerId, a.businessName]));
  const ratings = { lsaCustomerId: { in: ids }, feedbackSubmitted: true };
  const sent = { direction: "OUTBOUND" as const, source: { in: [...SENT_SOURCES] }, lead: { lsaCustomerId: { in: ids } } };

  const [review, rated, messages, configured] = await Promise.all([
    prisma.lsaLead.count({ where: openProposals(ids) }),
    prisma.lsaLead.count({ where: ratings }),
    prisma.lsaMessage.count({ where: sent }),
    prisma.lsaAutomationConfig.findMany({ where: { lsaCustomerId: { in: ids } }, select: { lsaCustomerId: true } }),
  ]);
  const hasConfig = new Set(configured.map((c) => c.lsaCustomerId));
  const data: LsaPageData = {
    counts: { review, clients: accounts.length, history: rated + messages },
    candidates: accounts.filter((a) => !hasConfig.has(a.lsaCustomerId)).map((a) => ({ id: a.lsaCustomerId, businessName: a.businessName })),
  };

  if (tab === "clients") {
    const { rows, readiness } = await clientRows(byClient, accounts);
    data.clients = allRows(rows);
    data.insights = await loadLsaInsights(ids, readiness);
  }

  if (tab === "review") {
    const pages = Math.max(1, Math.ceil(review / PAGE_SIZE));
    const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
    const leads = await prisma.lsaLead.findMany({
      where: openProposals(ids),
      orderBy: { ratingProposedAt: "desc" },
      skip: (p - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    const latest = leads.length
      ? await prisma.lsaMessage.findMany({
          where: { leadId: { in: leads.map((l) => l.id) } },
          orderBy: { sentAt: "desc" },
          select: { leadId: true, body: true },
        })
      : [];
    const previewOf = new Map<string, string>();
    for (const m of latest) if (!previewOf.has(m.leadId)) previewOf.set(m.leadId, m.body);
    data.review = {
      items: leads.map((l) => ({
        leadId: l.id,
        lsaCustomerId: l.lsaCustomerId,
        businessName: nameOf.get(l.lsaCustomerId) ?? "",
        service: humanizeService(l.serviceId),
        preview: previewOf.get(l.id) ?? null,
        proposal: l.ratingProposal === "GOOD" ? "GOOD" : "BAD",
        reasonCategory: l.ratingReasonCategory ?? null,
        rationale: l.ratingRationale ?? null,
        confidence: l.ratingConfidence ?? null,
        proposedAt: iso(l.ratingProposedAt),
      })),
      page: p,
      pages,
      total: review,
    };
  }

  if (tab === "history") {
    data.history = await mergedPage<LsaHistoryItem>(data.counts.history, page, async (take) => {
      const [leads, msgs] = await Promise.all([
        prisma.lsaLead.findMany({ where: ratings, orderBy: { updatedAt: "desc" }, take }),
        prisma.lsaMessage.findMany({
          where: sent,
          orderBy: { sentAt: "desc" },
          take,
          include: { lead: { select: { lsaCustomerId: true } } },
        }),
      ]);
      return [
        ...leads.map((l) => {
          const at = iso(l.updatedAt)!;
          const reason = l.rating === "BAD" && l.ratingReasonCategory ? ` · ${l.ratingReasonCategory}` : "";
          const item: LsaHistoryItem = {
            kind: "rating",
            id: l.id,
            leadId: l.id,
            lsaCustomerId: l.lsaCustomerId,
            businessName: nameOf.get(l.lsaCustomerId) ?? "",
            label: `Rated ${l.rating ?? ""}`.trim(),
            text: (humanizeService(l.serviceId) ?? "Lead") + reason,
            at,
          };
          return { item, sortAt: at };
        }),
        ...msgs.map((m) => {
          const at = iso(m.sentAt)!;
          const item: LsaHistoryItem = {
            kind: "message",
            id: m.id,
            leadId: m.leadId,
            lsaCustomerId: m.lead.lsaCustomerId,
            businessName: nameOf.get(m.lead.lsaCustomerId) ?? "",
            label: SENT_LABEL[m.source] ?? "Reply",
            text: m.body,
            at,
          };
          return { item, sortAt: at };
        }),
      ];
    });
  }

  return data;
}

/**
 * Team overview: per agency with `tool:lsa` on, how many linked ids of ACTIVE clients are on / need
 * setup / have a problem, and how many proposals wait for review. Unscoped (prisma); never import this
 * from portal code.
 */
export async function lsaCounts(agencyIds: string[] | "all"): Promise<ToolCounts[]> {
  const agencies = await prisma.agency.findMany({
    where: { features: { has: "tool:lsa" }, ...(agencyIds === "all" ? {} : { id: { in: agencyIds } }) },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  const agencyIdList = agencies.map((a) => a.id);
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", agencyId: { in: agencyIdList }, ...featureClientWhere("tool:lsa") },
    select: { id: true, businessName: true, agencyId: true },
  });
  const agencyOf = new Map(clients.map((c) => [c.id, c.agencyId]));
  const byClient = clients.length
    ? (await externalIdsByClient("GOOGLE_ADS", { id: { in: clients.map((c) => c.id) } })).filter(
        (c) => agencyOf.get(c.clientAccountId) === c.agencyId,
      )
    : [];
  const accounts = accountsOf(byClient, new Map(clients.map((c) => [c.id, c.businessName])));
  const clientOfId = new Map(accounts.map((a) => [a.lsaCustomerId, a.clientAccountId]));
  const [{ rows }, proposals] = await Promise.all([
    clientRows(byClient, accounts),
    accounts.length
      ? prisma.lsaLead.groupBy({ by: ["lsaCustomerId"], where: openProposals([...clientOfId.keys()]), _count: { _all: true } })
      : Promise.resolve([] as { lsaCustomerId: string; _count: { _all: number } }[]),
  ]);
  const out = new Map<string, ToolCounts>(agencyIdList.map((id) => [id, { agencyId: id, on: 0, setup: 0, problem: 0, review: 0 }]));
  for (const r of rows) {
    const c = out.get(agencyOf.get(r.clientAccountId)!);
    if (c && r.status !== "off") c[r.status] += 1;
  }
  for (const g of proposals) {
    const c = out.get(agencyOf.get(clientOfId.get(g.lsaCustomerId)!)!);
    if (c) c.review += g._count._all;
  }
  return [...out.values()];
}
