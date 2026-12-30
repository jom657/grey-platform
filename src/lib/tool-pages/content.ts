// Content tool page data. `loadContentPage` reads one agency through tenantDb(agencyId) and is what
// the portal page shows; `contentCounts` is the team overview's cross-agency reader (unscoped prisma)
// and must never be imported by portal code. No query here returns a config row as it is, so the
// WordPress password (wpAppPasswordEnc) and the writer's reviewer notes never reach a payload.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { readinessOf, type ClientReadiness } from "@/lib/blog/content-runs";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import { SOCIAL_CHANNEL_LABELS, parseSocialResults, socialOutcomeText } from "@/lib/blog/social-posts";
import { loadContentInsights, type ContentInsights } from "./content-insights";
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

export type ContentReviewItem =
  | {
      kind: "post";
      id: string;
      clientAccountId: string;
      businessName: string;
      title: string;
      status: "PENDING_APPROVAL" | "CHANGES_REQUESTED";
      createdAt: string;
    }
  | {
      kind: "research";
      id: string;
      clientAccountId: string;
      businessName: string;
      location: string;
      seedTopic: string | null;
      ideas: number;
      createdAt: string;
    };

export type ContentHistoryItem = {
  id: string;
  businessName: string;
  title: string;
  /** SCHEDULED only for social posts (an approved agent action waiting for its time). */
  status: "PUBLISHED" | "PARTIAL" | "FAILED" | "SCHEDULED";
  at: string;
  url: string | null;
  error: string | null;
  /** A social post's channels, by name (W3 Task 9); absent for blog posts. */
  channels?: string[];
};

export type ContentPageData = {
  counts: { review: number; clients: number; history: number };
  review?: Paged<ContentReviewItem>;
  clients?: Paged<ToolClientRow>;
  history?: Paged<ContentHistoryItem>;
  /** Only on the clients tab. */
  insights?: ContentInsights;
  /** ACTIVE clients not on Blog & Social yet (for the team's Add clients). */
  candidates: { id: string; businessName: string }[];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The delegate calls this file makes; both `prisma` and `tenantDb(agencyId)` fit. */
type Reader = {
  blogAutomationConfig: { findMany(args: any): Promise<any[]> };
  blogPost: { findMany(args: any): Promise<any[]> };
  blogContentRun: { findMany(args: any): Promise<any[]>; groupBy(args: any): Promise<any> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

type Client = { id: string; businessName: string; aiContext: string | null; website: string | null; brain: unknown; status: string };

const PROBLEM_WINDOW_MS = 7 * 86_400_000;
const CADENCE: Record<string, string> = {
  MONTHLY: "Monthly",
  BIWEEKLY: "Every 2 weeks",
  WEEKLY: "Weekly",
  TWICE_WEEKLY: "Twice weekly",
};
const MISSING: Record<ClientReadiness["missing"][number], string> = {
  AI_CONTEXT: "AI context",
  WEBSITE: "website",
  SERVICES: "services",
};
const REVIEW_POSTS = ["PENDING_APPROVAL", "CHANGES_REQUESTED"] as ("PENDING_APPROVAL" | "CHANGES_REQUESTED")[];
const HISTORY_POSTS = ["PUBLISHED", "PARTIAL", "FAILED"] as ("PUBLISHED" | "PARTIAL" | "FAILED")[];
const HISTORY_SOCIAL = ["PUBLISHED", "PARTIAL", "FAILED", "SCHEDULED"] as ("PUBLISHED" | "PARTIAL" | "FAILED" | "SCHEDULED")[];
const CLIENT_SELECT = { id: true, businessName: true, aiContext: true, website: true, brain: true, status: true } as const;

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** The setup fix: the client's Setup tab, the same as the other tool pages. */
export const contentSettingsHref = (clientAccountId: string) => `/portal/clients/${clientAccountId}?tab=setup`;

/** One row per enrolled client: status, fix link, last / next run and mode (definitions in the tool-pages plan, Task 7). */
async function clientRows(db: Reader, clients: Client[], now: Date): Promise<ToolClientRow[]> {
  if (clients.length === 0) return [];
  const inIds = { clientAccountId: { in: clients.map((c) => c.id) } };
  const [configs, lastRuns, failedRuns, failedPosts] = await Promise.all([
    db.blogAutomationConfig.findMany({
      where: inIds,
      select: { clientAccountId: true, cadence: true, autoPublish: true, nextDueAt: true },
    }),
    db.blogContentRun.groupBy({ by: ["clientAccountId"], where: inIds, _max: { startedAt: true } }),
    // Only the problem window: a latest run that failed longer ago isn't a problem, and the read stays small.
    db.blogContentRun.findMany({
      where: { ...inIds, status: "FAILED", startedAt: { gte: new Date(now.getTime() - PROBLEM_WINDOW_MS) } },
      select: { clientAccountId: true, startedAt: true },
    }),
    db.blogPost.findMany({
      where: { ...inIds, status: "FAILED", updatedAt: { gte: new Date(now.getTime() - PROBLEM_WINDOW_MS) } },
      select: { clientAccountId: true },
    }),
  ]);
  const cfgBy = new Map(configs.map((c) => [c.clientAccountId as string, c]));
  const lastBy = new Map<string, string | null>(
    (lastRuns as { clientAccountId: string; _max: { startedAt: Date | null } }[]).map((g) => [g.clientAccountId, iso(g._max.startedAt)]),
  );
  // The latest run failed: a failed run started at the client's latest start time.
  const lastFailed = new Set(
    failedRuns.filter((r) => iso(r.startedAt) === lastBy.get(r.clientAccountId)).map((r) => r.clientAccountId as string),
  );
  const postFailed = new Set(failedPosts.map((p) => p.clientAccountId as string));

  const rows = clients.map((c): ToolClientRow => {
    const cfg = cfgBy.get(c.id);
    const readiness = readinessOf(c);
    let status: ToolStatus = "on";
    let fixHref: string | null = null;
    let problem: string | null = null;
    if (readiness.missing.length > 0) {
      status = "setup";
      fixHref = contentSettingsHref(c.id);
      problem = `Finish this client's setup: ${readiness.missing.map((m) => MISSING[m]).join(", ")}`;
    } else if (lastFailed.has(c.id)) {
      status = "problem";
      problem = "The last run failed";
    } else if (postFailed.has(c.id)) {
      status = "problem";
      problem = "A post failed to publish";
    }
    const cadence = CADENCE[cfg?.cadence ?? "MONTHLY"] ?? CADENCE.MONTHLY;
    return {
      clientAccountId: c.id,
      businessName: c.businessName,
      status,
      problem,
      fixHref,
      last: lastBy.get(c.id) ?? null,
      next: iso(cfg?.nextDueAt),
      mode: cadence + (cfg?.autoPublish ? " · auto-publish" : " · you approve"),
    };
  });
  return sortClientRows(rows);
}

export async function loadContentPage(
  agencyId: string,
  tab: ToolTab,
  page: number,
  opts: { rawErrors: boolean },
): Promise<ContentPageData> {
  const db = tenantDb(agencyId);
  const now = new Date();
  const active: Client[] = await db.clientAccount.findMany({
    where: { status: "ACTIVE" },
    select: CLIENT_SELECT,
    orderBy: { businessName: "asc" },
  });
  const ids = active.map((c) => c.id);
  const nameOf = new Map(active.map((c) => [c.id, c.businessName]));
  const inIds = { clientAccountId: { in: ids } };
  const reviewPosts = { ...inIds, status: { in: REVIEW_POSTS } };
  const reviewLists = { ...inIds, status: "PENDING_APPROVAL" as const };
  const historyPosts = { ...inIds, status: { in: HISTORY_POSTS } };
  const historySocial = { ...inIds, status: { in: HISTORY_SOCIAL } };

  const [qPosts, qLists, hPosts, hSocial, enrolledRows] = await Promise.all([
    db.blogPost.count({ where: reviewPosts }),
    db.blogKeywordResearch.count({ where: reviewLists }),
    db.blogPost.count({ where: historyPosts }),
    db.clientSocialPost.count({ where: historySocial }),
    db.automationClient.findMany({
      where: { ...inIds, enabled: true, automation: { key: BLOG_AUTOMATION_KEY } },
      select: { clientAccountId: true },
    }),
  ]);
  const enrolled = new Set(enrolledRows.map((r: { clientAccountId: string }) => r.clientAccountId));
  const clients = active.filter((c) => enrolled.has(c.id));
  const data: ContentPageData = {
    counts: { review: qPosts + qLists, clients: clients.length, history: hPosts + hSocial },
    candidates: active.filter((c) => !enrolled.has(c.id)).map((c) => ({ id: c.id, businessName: c.businessName })),
  };

  if (tab === "clients") {
    const [rows, insights] = await Promise.all([
      clientRows(db, clients, now),
      loadContentInsights(db, clients.map((c) => ({ id: c.id, missing: readinessOf(c).missing })), now),
    ]);
    data.clients = allRows(rows);
    data.insights = insights;
  }

  if (tab === "review") {
    data.review = await mergedPage<ContentReviewItem>(data.counts.review, page, async (take) => {
      const [posts, lists] = await Promise.all([
        db.blogPost.findMany({
          where: reviewPosts,
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, clientAccountId: true, title: true, status: true, createdAt: true },
        }),
        db.blogKeywordResearch.findMany({
          where: reviewLists,
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, clientAccountId: true, location: true, seedTopic: true, rows: true, createdAt: true },
        }),
      ]);
      return [
        ...posts.map((p) => {
          const at = iso(p.createdAt)!;
          const item: ContentReviewItem = {
            kind: "post",
            id: p.id,
            clientAccountId: p.clientAccountId,
            businessName: nameOf.get(p.clientAccountId) ?? "",
            title: p.title,
            status: p.status as "PENDING_APPROVAL" | "CHANGES_REQUESTED",
            createdAt: at,
          };
          return { item, sortAt: at };
        }),
        ...lists.map((l) => {
          const at = iso(l.createdAt)!;
          const item: ContentReviewItem = {
            kind: "research",
            id: l.id,
            clientAccountId: l.clientAccountId,
            businessName: nameOf.get(l.clientAccountId) ?? "",
            location: l.location,
            seedTopic: l.seedTopic ?? null,
            ideas: Array.isArray(l.rows) ? l.rows.length : 0,
            createdAt: at,
          };
          return { item, sortAt: at };
        }),
      ];
    });
  }

  if (tab === "history") {
    data.history = await mergedPage<ContentHistoryItem>(data.counts.history, page, async (take) => {
      // Sorted by the last change (a failed post has no publishedAt; updatedAt is when it failed).
      const [posts, socials] = await Promise.all([
        db.blogPost.findMany({
          where: historyPosts,
          orderBy: { updatedAt: "desc" },
          take,
          select: { id: true, clientAccountId: true, title: true, status: true, publishedAt: true, updatedAt: true, wpUrl: true, error: true },
        }),
        db.clientSocialPost.findMany({
          where: historySocial,
          orderBy: { updatedAt: "desc" },
          take,
          select: { id: true, clientAccountId: true, status: true, channels: true, results: true, error: true, scheduledFor: true, publishedAt: true, updatedAt: true },
        }),
      ]);
      const blogItems = posts.map((p) => ({
        item: {
          id: p.id,
          businessName: nameOf.get(p.clientAccountId) ?? "",
          title: p.title,
          status: p.status as ContentHistoryItem["status"],
          at: iso(p.publishedAt ?? p.updatedAt)!,
          url: p.wpUrl ?? null,
          error: p.error ? (opts.rawErrors ? p.error : portalErrorText("publish")) : null,
        },
        sortAt: iso(p.updatedAt)!,
      }));
      const socialItems = socials.map((s) => {
        const results = parseSocialResults(s.results);
        const status = s.status as ContentHistoryItem["status"];
        // Agencies read the fixed outcome ("Posted to Facebook. Instagram failed."), never provider text.
        const plainError = results.some((r) => r.status === "FAILED") ? socialOutcomeText(results) : portalErrorText("publish");
        const failed = status === "FAILED" || status === "PARTIAL";
        const item: ContentHistoryItem = {
          id: s.id,
          businessName: nameOf.get(s.clientAccountId) ?? "",
          title: "Social post",
          status,
          at: iso(status === "SCHEDULED" ? (s.scheduledFor ?? s.updatedAt) : (s.publishedAt ?? s.updatedAt))!,
          url: results.find((r) => r.status === "PUBLISHED" && r.url)?.url ?? null,
          error: failed ? (opts.rawErrors && s.error ? s.error : plainError) : null,
          channels: (s.channels as (keyof typeof SOCIAL_CHANNEL_LABELS)[]).map((c) => SOCIAL_CHANNEL_LABELS[c] ?? c),
        };
        return { item, sortAt: iso(s.updatedAt)! };
      });
      return [...blogItems, ...socialItems];
    });
  }

  return data;
}

/**
 * Team overview: per agency with `tool:content` on, how many enrolled ACTIVE clients are on / need
 * setup / have a problem, and how many items wait for review. Unscoped (prisma); never import this
 * from portal code.
 */
export async function contentCounts(agencyIds: string[] | "all"): Promise<ToolCounts[]> {
  const agencies = await prisma.agency.findMany({
    where: { features: { has: "tool:content" }, ...(agencyIds === "all" ? {} : { id: { in: agencyIds } }) },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  const agencyIdList = agencies.map((a) => a.id);
  const active = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", agencyId: { in: agencyIdList } },
    select: { ...CLIENT_SELECT, agencyId: true },
  });
  const agencyOf = new Map(active.map((c) => [c.id, c.agencyId]));
  const inIds = { clientAccountId: { in: active.map((c) => c.id) } };
  const [enrolledRows, posts, lists] = await Promise.all([
    prisma.automationClient.findMany({
      where: { ...inIds, enabled: true, automation: { key: BLOG_AUTOMATION_KEY } },
      select: { clientAccountId: true },
    }),
    prisma.blogPost.groupBy({ by: ["clientAccountId"], where: { ...inIds, status: { in: REVIEW_POSTS } }, _count: { _all: true } }),
    prisma.blogKeywordResearch.groupBy({ by: ["clientAccountId"], where: { ...inIds, status: "PENDING_APPROVAL" }, _count: { _all: true } }),
  ]);
  const enrolled = new Set(enrolledRows.map((r) => r.clientAccountId));
  const rows = await clientRows(prisma as unknown as Reader, active.filter((c) => enrolled.has(c.id)), new Date());
  const out = new Map<string, ToolCounts>(agencyIdList.map((id) => [id, { agencyId: id, on: 0, setup: 0, problem: 0, review: 0 }]));
  for (const r of rows) {
    const c = out.get(agencyOf.get(r.clientAccountId)!);
    if (c && r.status !== "off") c[r.status] += 1;
  }
  for (const g of [...posts, ...lists]) {
    const c = out.get(agencyOf.get(g.clientAccountId)!);
    if (c) c.review += g._count._all;
  }
  return [...out.values()];
}
