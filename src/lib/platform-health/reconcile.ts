// Platform health reconcile (operator console Task 3): rebuilds the PlatformIssue
// table from current state.
//
// - New subject → a row. Present → lastSeenAt = now, resolvedAt cleared. Open
//   but absent → resolvedAt = now (rows of a collector that failed are left alone).
// - A subject that comes back keeps firstSeenAt (and lastAlertedAt) only when it
//   was resolved less than an hour ago; otherwise both start over.
// - Writes are set-based: one createMany, one UPDATE … FROM unnest(…), one
//   updateMany, so the query count doesn't grow with agencies or clients.
//
// Triggers: ensureFreshIssues() from pages (single-flight, at most every 15 min;
// the main trigger before go-live, since schedulers don't run while
// OUTBOUND_MODE=off), reconcileSubject() after a Fix action, and the 15-minute
// cron in src/lib/scheduler.ts (live only). Single Railway instance: the
// in-memory "last run" and single-flight are per process.
import prisma from "@/lib/prisma";
import { collectAutomationRun, collectIssuesDetailed, partForSubject, type CollectPart, type IssueDraft } from "./collect";

export type { IssueDraft } from "./collect";

/** A resolved subject that comes back within this keeps its firstSeenAt. */
export const REOPEN_KEEP_MS = 60 * 60_000;
export const DEFAULT_MAX_AGE_MS = 15 * 60_000;
/** After a failed reconcile, pages wait this long before trying again (review M5). */
export const RETRY_AFTER_FAILURE_MS = 60_000;

type ExistingRow = {
  id: string;
  subjectKey: string;
  firstSeenAt: Date;
  resolvedAt: Date | null;
  lastAlertedAt: Date | null;
};

export type ReconcilePlan = {
  create: IssueDraft[];
  touch: { draft: IssueDraft; firstSeenAt: Date; lastAlertedAt: Date | null; reopened: boolean }[];
  resolveIds: string[];
};

/**
 * What to write, from the rows that exist (every open row plus any row for a
 * drafted subject) and the drafts. Pure. `protectedPrefixes`: subjects whose
 * collector failed, never resolved here. `scope`: only these subjects are
 * resolved (reconcileSubject).
 */
export function planReconcile(
  existing: ExistingRow[],
  drafts: IssueDraft[],
  now: Date,
  opts: { protectedPrefixes?: string[]; scope?: Set<string> } = {},
): ReconcilePlan {
  const byKey = new Map(existing.map((r) => [r.subjectKey, r]));
  const seen = new Set<string>();
  const plan: ReconcilePlan = { create: [], touch: [], resolveIds: [] };
  for (const d of drafts) {
    if (seen.has(d.subjectKey)) continue;
    seen.add(d.subjectKey);
    const row = byKey.get(d.subjectKey);
    if (!row) {
      plan.create.push(d);
    } else if (!row.resolvedAt) {
      plan.touch.push({ draft: d, firstSeenAt: row.firstSeenAt, lastAlertedAt: row.lastAlertedAt, reopened: false });
    } else if (now.getTime() - row.resolvedAt.getTime() < REOPEN_KEEP_MS) {
      plan.touch.push({ draft: d, firstSeenAt: row.firstSeenAt, lastAlertedAt: row.lastAlertedAt, reopened: true });
    } else {
      plan.touch.push({ draft: d, firstSeenAt: now, lastAlertedAt: null, reopened: true });
    }
  }
  const prefixes = opts.protectedPrefixes ?? [];
  for (const r of existing) {
    if (r.resolvedAt || seen.has(r.subjectKey)) continue;
    if (opts.scope && !opts.scope.has(r.subjectKey)) continue;
    if (prefixes.some((p) => r.subjectKey.startsWith(p))) continue;
    plan.resolveIds.push(r.id);
  }
  return plan;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function applyPlan(plan: ReconcilePlan, now: Date): Promise<void> {
  const nowIso = now.toISOString();
  if (plan.touch.length) {
    const t = plan.touch;
    // Timestamps travel as ISO text and are cast to timestamp (the columns hold UTC without a zone).
    await prisma.$executeRaw`
      UPDATE "PlatformIssue" AS p SET
        kind = v.kind,
        "agencyId" = v.agency,
        "clientAccountId" = v.client,
        message = v.message,
        "fixHref" = v.fix,
        "adminOnlyFix" = v.admin,
        "firstSeenAt" = v.first::timestamp(3),
        -- Only the digest stamps lastAlertedAt: a reconcile never lowers it or
        -- clears it, except when the row starts a new episode (firstSeenAt moves forward).
        "lastAlertedAt" = CASE
          WHEN v.first::timestamp(3) > p."firstSeenAt" THEN v.alerted::timestamp(3)
          ELSE GREATEST(p."lastAlertedAt", v.alerted::timestamp(3))
        END,
        "lastSeenAt" = ${nowIso}::timestamp(3),
        "resolvedAt" = NULL
      FROM unnest(
        ${t.map((x) => x.draft.subjectKey)}::text[],
        ${t.map((x) => x.draft.kind)}::text[],
        ${t.map((x) => x.draft.agencyId)}::text[],
        ${t.map((x) => x.draft.clientAccountId)}::text[],
        ${t.map((x) => x.draft.message)}::text[],
        ${t.map((x) => x.draft.fixHref)}::text[],
        ${t.map((x) => x.draft.adminOnlyFix)}::boolean[],
        ${t.map((x) => iso(x.firstSeenAt))}::text[],
        ${t.map((x) => iso(x.lastAlertedAt))}::text[]
      ) AS v(key, kind, agency, client, message, fix, admin, first, alerted)
      WHERE p."subjectKey" = v.key`;
  }
  if (plan.create.length) {
    await prisma.platformIssue.createMany({
      data: plan.create.map((d) => ({ ...d, firstSeenAt: now, lastSeenAt: now })),
      skipDuplicates: true, // another process may have opened it meanwhile
    });
  }
  if (plan.resolveIds.length) {
    await prisma.platformIssue.updateMany({ where: { id: { in: plan.resolveIds }, resolvedAt: null }, data: { resolvedAt: now } });
  }
}

const EXISTING_SELECT = { id: true, subjectKey: true, firstSeenAt: true, resolvedAt: true, lastAlertedAt: true } as const;

let lastReconciledAt: number | null = null;
let inflight: Promise<void> | null = null;

/** Rebuild every subject. Returns how many opened (new or reopened), resolved, and are open now. */
export async function reconcileIssues(now = new Date()): Promise<{ opened: number; resolved: number; open: number }> {
  const { drafts, failedPrefixes } = await collectIssuesDetailed(now);
  const keys = [...new Set(drafts.map((d) => d.subjectKey))];
  const existing = await prisma.platformIssue.findMany({
    where: { OR: [{ resolvedAt: null }, ...(keys.length ? [{ subjectKey: { in: keys } }] : [])] },
    select: EXISTING_SELECT,
  });
  const plan = planReconcile(existing, drafts, now, { protectedPrefixes: failedPrefixes });
  await applyPlan(plan, now);
  lastReconciledAt = now.getTime();
  const openBefore = existing.filter((r) => !r.resolvedAt).length;
  const reopened = plan.touch.filter((t) => t.reopened).length;
  return {
    opened: plan.create.length + reopened,
    resolved: plan.resolveIds.length,
    open: openBefore + plan.create.length + reopened - plan.resolveIds.length,
  };
}

/**
 * What a Fix action re-checks: a subject key, or every subject one collector
 * owns for an agency or a client (or, with neither, all of them).
 */
export type FixSelector = string | { part: CollectPart; agencyId?: string; clientAccountId?: string };

type Subject = { subjectKey: string; agencyId: string | null; clientAccountId: string | null };

function selects(sel: FixSelector, x: Subject): boolean {
  if (typeof sel === "string") return x.subjectKey === sel;
  if (partForSubject(x.subjectKey) !== sel.part) return false;
  if (sel.agencyId && x.agencyId !== sel.agencyId) return false;
  if (sel.clientAccountId && x.clientAccountId !== sel.clientAccountId) return false;
  return true;
}

/**
 * Re-check these subjects now (after a Fix action), running only the collectors
 * that own them. Subjects outside the selectors are untouched, and rows of a
 * collector that failed are left as they were.
 */
export async function reconcileSubjects(selectors: FixSelector[]): Promise<void> {
  // A finished automation run re-checks only its own subject: one indexed
  // query, not the 180-day scan over every client (final re-review N1).
  if (selectors.length > 0 && selectors.every((s) => typeof s === "string" && s.startsWith("run:"))) {
    await reconcileRunSubjects(selectors as string[]);
    return;
  }
  const parts = new Set<CollectPart>();
  for (const s of selectors) {
    const part = typeof s === "string" ? partForSubject(s) : s.part;
    if (part) parts.add(part);
  }
  if (parts.size === 0) return;
  const now = new Date();
  const { drafts, failedPrefixes } = await collectIssuesDetailed(now, [...parts]);
  const mine = drafts.filter((d) => selectors.some((s) => selects(s, d)));
  const keys = [...new Set([...mine.map((d) => d.subjectKey), ...selectors.filter((s): s is string => typeof s === "string")])];
  const objs = selectors.filter((s): s is Exclude<FixSelector, string> => typeof s !== "string");
  const agencyIds = objs.map((s) => s.agencyId).filter((x): x is string => !!x);
  const clientIds = objs.map((s) => s.clientAccountId).filter((x): x is string => !!x);
  const anyOpen = objs.some((s) => !s.agencyId && !s.clientAccountId);
  const existing = await prisma.platformIssue.findMany({
    where: {
      OR: [
        ...(keys.length ? [{ subjectKey: { in: keys } }] : []),
        ...(anyOpen ? [{ resolvedAt: null }] : []),
        ...(agencyIds.length ? [{ resolvedAt: null, agencyId: { in: agencyIds } }] : []),
        ...(clientIds.length ? [{ resolvedAt: null, clientAccountId: { in: clientIds } }] : []),
      ],
    },
    select: { ...EXISTING_SELECT, agencyId: true, clientAccountId: true },
  });
  const scope = new Set(existing.filter((r) => selectors.some((s) => selects(s, r))).map((r) => r.subjectKey));
  await applyPlan(planReconcile(existing, mine, now, { protectedPrefixes: failedPrefixes, scope }), now);
}

async function reconcileRunSubjects(keys: string[]): Promise<void> {
  const now = new Date();
  const drafts: IssueDraft[] = [];
  const failedPrefixes: string[] = [];
  for (const key of keys) {
    const [, client, ...rest] = key.split(":");
    const automationId = rest.join(":");
    if (!client || !automationId) continue;
    try {
      drafts.push(...(await collectAutomationRun(client === "none" ? null : client, automationId, now)));
    } catch (err) {
      console.error("[platform-health] run re-check failed:", err instanceof Error ? err.message : err);
      failedPrefixes.push(key);
    }
  }
  const existing = await prisma.platformIssue.findMany({
    where: { subjectKey: { in: keys } },
    select: EXISTING_SELECT,
  });
  await applyPlan(planReconcile(existing, drafts, now, { protectedPrefixes: failedPrefixes, scope: new Set(keys) }), now);
}

/** Re-check one subject now, with only the collector that owns it. */
export async function reconcileSubject(subjectKey: string): Promise<void> {
  await reconcileSubjects([subjectKey]);
}

/**
 * Reconcile when the data is older than maxAgeMs; single-flight per process, so
 * two pages opened at once run it once. The first call after boot takes the age
 * from max(lastSeenAt). Never throws: a failed run leaves the table as it was.
 */
export function ensureFreshIssues(maxAgeMs = DEFAULT_MAX_AGE_MS): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      if (lastReconciledAt === null) {
        const agg = await prisma.platformIssue.aggregate({ _max: { lastSeenAt: true } });
        lastReconciledAt = agg._max.lastSeenAt?.getTime() ?? 0;
      }
      if (Date.now() - lastReconciledAt < maxAgeMs) return;
      await reconcileIssues();
    } catch (err) {
      console.error("[platform-health] reconcile failed:", err instanceof Error ? err.message : err);
      // Back off: the next page view retries after a minute, not at once.
      lastReconciledAt = Date.now() - maxAgeMs + RETRY_AFTER_FAILURE_MS;
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Tests only. */
export function __resetHealthForTests(): void {
  lastReconciledAt = null;
  inflight = null;
}
