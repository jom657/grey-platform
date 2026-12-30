// Business Profile tool page data. `loadGbpPage` reads one agency through tenantDb(agencyId) and is
// what the portal page shows; `gbpCounts` is the team overview's cross-agency reader (unscoped
// prisma) and must never be imported by portal code.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { featureClientWhere } from "@/lib/agencies/features";
import { externalIdsByClient } from "@/lib/platform/data-source-ids";
import { isGbpSetUp } from "@/lib/gbp/oauth";
import { checkClientLogins } from "@/lib/platform/client-login";
import { loadGbpInsights, type GbpInsights } from "./gbp-insights";
import {
  allRows,
  mergedPage,
  portalErrorText,
  sortClientRows,
  type Paged,
  type ToolClientRow,
  type ToolCounts,
  type ToolStatus,
  type ToolTab,
} from "./types";

export type GbpReviewItem =
  | { kind: "post"; id: string; clientAccountId: string; businessName: string; body: string; imageUrl: string | null; createdAt: string }
  | {
      kind: "reply";
      id: string;
      clientAccountId: string;
      businessName: string;
      reviewer: string;
      starRating: number;
      comment: string | null;
      draftText: string;
      createdAt: string;
    };

export type GbpHistoryItem = {
  kind: "post" | "reply";
  id: string;
  businessName: string;
  text: string;
  at: string;
  url: string | null;
  error: string | null;
  /** `Scheduled for <date>` on a post waiting for its time; null otherwise. */
  note: string | null;
};

export type GbpPageData = {
  counts: { review: number; clients: number; history: number };
  review?: Paged<GbpReviewItem>;
  clients?: Paged<ToolClientRow>;
  history?: Paged<GbpHistoryItem>;
  /** Only on the clients tab. */
  insights?: GbpInsights;
  candidates: { id: string; businessName: string }[];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The delegate calls this file makes; both `prisma` and `tenantDb(agencyId)` fit. */
type Reader = {
  gbpAutomationConfig: { findMany(args: any): Promise<any[]> };
  gbpPost: { findMany(args: any): Promise<any[]>; groupBy(args: any): Promise<any> };
  gbpReviewRecord: { findMany(args: any): Promise<any[]>; groupBy(args: any): Promise<any> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

type Client = { id: string; businessName: string };

const PROBLEM_WINDOW_MS = 7 * 86_400_000;
const REPLY_MODE: Record<string, (minStars: number) => string> = {
  MANUAL: () => "Replies by hand",
  AUTO_DRAFT: () => "Drafts replies",
  AUTO_POST: (n) => `Posts replies ≥ ${n}★`,
};

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const later = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : a > b ? a : b);
const earlier = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : a < b ? a : b);

/** "Scheduled for Dec 20, 2026, 9:00 AM UTC" (fixed zone, so server and browser agree). */
function scheduledText(d: Date | string): string {
  const at = new Date(d).toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  return `Scheduled for ${at} UTC`;
}

/** Only a real web link is shown; Google's resource name (accounts/…/localPosts/…) isn't one. */
function publicPostUrl(googlePostName: string | null): string | null {
  return googlePostName && /^https:\/\//.test(googlePostName) ? googlePostName : null;
}

/** One row per client: status, fix link, last / next run and mode (definitions in the tool-pages plan, Task 3). */
async function clientRows(db: Reader, clients: Client[], now: Date): Promise<ToolClientRow[]> {
  if (clients.length === 0) return [];
  const ids = clients.map((c) => c.id);
  const inIds = { clientAccountId: { in: ids } };
  const [withIds, configs, failed, lastPosts, lastReplies, scheduled] = await Promise.all([
    externalIdsByClient("GOOGLE_GBP", { id: { in: ids } }),
    db.gbpAutomationConfig.findMany({ where: inIds }),
    db.gbpPost.findMany({
      where: { ...inIds, status: "FAILED", updatedAt: { gte: new Date(now.getTime() - PROBLEM_WINDOW_MS) } },
      select: { clientAccountId: true },
    }),
    db.gbpPost.groupBy({ by: ["clientAccountId"], where: { ...inIds, publishedAt: { not: null } }, _max: { publishedAt: true } }),
    db.gbpReviewRecord.groupBy({ by: ["clientAccountId"], where: { ...inIds, postedAt: { not: null } }, _max: { postedAt: true } }),
    db.gbpPost.groupBy({ by: ["clientAccountId"], where: { ...inIds, status: "SCHEDULED" }, _min: { scheduledFor: true } }),
  ]);
  const hasId = new Set(withIds.filter((c) => c.ids.length > 0).map((c) => c.clientAccountId));
  // isGbpConfigured per client, batched: GBP sign-in set up on this server, and the client's login works.
  const configured = new Set<string>();
  if (hasId.size > 0 && isGbpSetUp()) {
    try {
      const checks = await checkClientLogins([...hasId], "GOOGLE_GBP");
      for (const [id, check] of checks) if (check.ok) configured.add(id);
    } catch (err) {
      // Reads as "needs setup" for everyone this time rather than failing the page.
      console.error("[tool-pages/gbp] login check failed:", err instanceof Error ? err.message : "error");
    }
  }
  const cfgBy = new Map(configs.map((c) => [c.clientAccountId as string, c]));
  const failedSet = new Set(failed.map((f) => f.clientAccountId as string));
  const lastPost = new Map<string, string | null>(
    (lastPosts as { clientAccountId: string; _max: { publishedAt: Date | null } }[]).map((g) => [g.clientAccountId, iso(g._max.publishedAt)]),
  );
  const lastReply = new Map<string, string | null>(
    (lastReplies as { clientAccountId: string; _max: { postedAt: Date | null } }[]).map((g) => [g.clientAccountId, iso(g._max.postedAt)]),
  );

  const nextScheduled = new Map<string, string | null>(
    (scheduled as { clientAccountId: string; _min: { scheduledFor: Date | null } }[]).map((g) => [g.clientAccountId, iso(g._min.scheduledFor)]),
  );

  const rows = clients.map((c): ToolClientRow => {
    const cfg = cfgBy.get(c.id);
    let status: ToolStatus;
    let fixHref: string | null = null;
    let problem: string | null = null;
    if (!hasId.has(c.id)) {
      status = "setup";
      fixHref = `/portal/clients/${c.id}?tab=setup`;
    } else if (!configured.has(c.id)) {
      status = "setup";
      fixHref = "/portal/settings?tab=accounts";
    } else if (cfg?.enabled && failedSet.has(c.id)) {
      status = "problem";
      problem = "A post failed to publish";
    } else {
      status = cfg?.enabled ? "on" : "off";
    }
    const replyMode = REPLY_MODE[cfg?.replyMode ?? "MANUAL"] ?? REPLY_MODE.MANUAL;
    const mode = replyMode(cfg?.autoPostMinStars ?? 4) + (cfg?.enabled && cfg.postsEnabled && !cfg.postAutoPublish ? " · posts need approval" : "");
    return {
      clientAccountId: c.id,
      businessName: c.businessName,
      status,
      problem,
      fixHref,
      last: later(lastPost.get(c.id) ?? null, lastReply.get(c.id) ?? null),
      // The next automatic post or the earliest scheduled one, whichever comes first.
      next: earlier(cfg?.enabled && cfg.postsEnabled ? iso(cfg.nextPostAt) : null, nextScheduled.get(c.id) ?? null),
      mode,
    };
  });
  return sortClientRows(rows);
}

export async function loadGbpPage(
  agencyId: string,
  tab: ToolTab,
  page: number,
  opts: { rawErrors: boolean },
): Promise<GbpPageData> {
  const db = tenantDb(agencyId);
  const now = new Date();
  const clients: Client[] = await db.clientAccount.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, businessName: true },
    orderBy: { businessName: "asc" },
  });
  const ids = clients.map((c) => c.id);
  const nameOf = new Map(clients.map((c) => [c.id, c.businessName]));
  const inIds = { clientAccountId: { in: ids } };
  const reviewPosts = { ...inIds, status: "QUEUED" as const };
  const reviewReplies = { ...inIds, replyState: "DRAFTED" as const };
  const historyPosts = { ...inIds, status: { in: ["PUBLISHED", "FAILED", "SCHEDULED"] as ("PUBLISHED" | "FAILED" | "SCHEDULED")[] } };
  const historyReplies = { ...inIds, replyState: "POSTED" as const };

  const [qPosts, qReplies, hPosts, hReplies, enabled] = await Promise.all([
    db.gbpPost.count({ where: reviewPosts }),
    db.gbpReviewRecord.count({ where: reviewReplies }),
    db.gbpPost.count({ where: historyPosts }),
    db.gbpReviewRecord.count({ where: historyReplies }),
    db.gbpAutomationConfig.findMany({ where: { ...inIds, enabled: true }, select: { clientAccountId: true } }),
  ]);
  const enabledSet = new Set(enabled.map((c: { clientAccountId: string }) => c.clientAccountId));
  const data: GbpPageData = {
    counts: { review: qPosts + qReplies, clients: clients.length, history: hPosts + hReplies },
    candidates: clients.filter((c) => !enabledSet.has(c.id)).map((c) => ({ id: c.id, businessName: c.businessName })),
  };

  if (tab === "clients") {
    const [rows, insights] = await Promise.all([clientRows(db, clients, now), loadGbpInsights(db, ids, now)]);
    data.clients = allRows(rows);
    data.insights = insights;
  }

  if (tab === "review") {
    data.review = await mergedPage<GbpReviewItem>(data.counts.review, page, async (take) => {
      const [posts, replies] = await Promise.all([
        db.gbpPost.findMany({ where: reviewPosts, orderBy: { createdAt: "desc" }, take }),
        db.gbpReviewRecord.findMany({ where: reviewReplies, orderBy: { draftedAt: "desc" }, take }),
      ]);
      return [
        ...posts.map((p) => {
          const at = iso(p.createdAt)!;
          const item: GbpReviewItem = {
            kind: "post",
            id: p.id,
            clientAccountId: p.clientAccountId,
            businessName: nameOf.get(p.clientAccountId) ?? "",
            body: p.body,
            imageUrl: p.imageUrl ?? null,
            createdAt: at,
          };
          return { item, sortAt: at };
        }),
        ...replies.map((r) => {
          const at = iso(r.draftedAt ?? r.createdAt)!;
          const item: GbpReviewItem = {
            kind: "reply",
            id: r.reviewId,
            clientAccountId: r.clientAccountId,
            businessName: nameOf.get(r.clientAccountId) ?? "",
            reviewer: r.reviewer,
            starRating: r.starRating,
            comment: r.comment ?? null,
            draftText: r.draftText ?? "",
            createdAt: at,
          };
          return { item, sortAt: at };
        }),
      ];
    });
  }

  if (tab === "history") {
    data.history = await mergedPage<GbpHistoryItem>(data.counts.history, page, async (take) => {
      const [posts, replies] = await Promise.all([
        // Posts sort by their last change (a failed post has no publishedAt; updatedAt is when it failed).
        db.gbpPost.findMany({ where: historyPosts, orderBy: { updatedAt: "desc" }, take }),
        db.gbpReviewRecord.findMany({ where: historyReplies, orderBy: { postedAt: "desc" }, take }),
      ]);
      return [
        ...posts.map((p) => ({
          item: {
            kind: "post" as const,
            id: p.id,
            businessName: nameOf.get(p.clientAccountId) ?? "",
            text: p.body,
            at: iso(p.status === "SCHEDULED" && p.scheduledFor ? p.scheduledFor : (p.publishedAt ?? p.updatedAt))!,
            url: publicPostUrl(p.googlePostName ?? null),
            error: p.error ? (opts.rawErrors ? p.error : portalErrorText("publish")) : null,
            note: p.status === "SCHEDULED" && p.scheduledFor ? scheduledText(p.scheduledFor) : null,
          },
          sortAt: iso(p.updatedAt)!,
        })),
        ...replies.map((r) => {
          const at = iso(r.postedAt ?? r.updatedAt ?? r.createdAt)!;
          return {
            item: { kind: "reply" as const, id: r.reviewId, businessName: nameOf.get(r.clientAccountId) ?? "", text: r.ownerReplyComment ?? "", at, url: null, error: null, note: null },
            sortAt: at,
          };
        }),
      ];
    });
  }

  return data;
}

/**
 * Team overview: per agency with `tool:gbp` on, how many ACTIVE clients are on / need setup / have a
 * problem, and how many items wait for review. Unscoped (prisma); never import this from portal code.
 */
export async function gbpCounts(agencyIds: string[] | "all"): Promise<ToolCounts[]> {
  const agencies = await prisma.agency.findMany({
    where: { features: { has: "tool:gbp" }, ...(agencyIds === "all" ? {} : { id: { in: agencyIds } }) },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  const agencyIdList = agencies.map((a) => a.id);
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", agencyId: { in: agencyIdList }, ...featureClientWhere("tool:gbp") },
    select: { id: true, businessName: true, agencyId: true },
  });
  const agencyOf = new Map(clients.map((c) => [c.id, c.agencyId]));
  const inIds = { clientAccountId: { in: clients.map((c) => c.id) } };
  const [rows, posts, replies] = await Promise.all([
    clientRows(prisma as unknown as Reader, clients, new Date()),
    prisma.gbpPost.groupBy({ by: ["clientAccountId"], where: { ...inIds, status: "QUEUED" }, _count: { _all: true } }),
    prisma.gbpReviewRecord.groupBy({ by: ["clientAccountId"], where: { ...inIds, replyState: "DRAFTED" }, _count: { _all: true } }),
  ]);
  const out = new Map<string, ToolCounts>(agencyIdList.map((id) => [id, { agencyId: id, on: 0, setup: 0, problem: 0, review: 0 }]));
  for (const r of rows) {
    const c = out.get(agencyOf.get(r.clientAccountId)!);
    if (c && r.status !== "off") c[r.status] += 1;
  }
  for (const g of [...posts, ...replies]) {
    const c = out.get(agencyOf.get(g.clientAccountId)!);
    if (c) c.review += g._count._all;
  }
  return [...out.values()];
}
