// The one write path for SEO Fixes decisions, shared by Tools → SEO Fixes (`prisma`) and the agency
// portal's SEO Fixes page (`tenantDb(agencyId)`). Every helper first proves the record is visible
// through `db` (a tenant db only sees its agency's clients), so another agency's id is "Not found"
// before anything else runs. State changes are atomic `updateMany` claims; a lost claim is
// "Already handled". No feature check here: the callers check `tool:seo-fixes` themselves.
import type { Prisma, SeoFix, SeoFixStatus, SeoFixType, SeoLiveCheck, SeoSkipReason } from "@prisma/client";
import type { ActionPayloadMap } from "@/lib/agency-agents/actions/kinds";
import { featureBlockFor } from "@/lib/agencies/features";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { verifyDoneFix } from "./followups";
import { gainLabelFor, howToApply } from "./instructions";
import type { Facts } from "./validate";
import { readPage, type SeoPlugin } from "./page-reader";
import { normalizePageUrl, siteHost } from "./urls";
import { SCAN_STALE_MS } from "./constants";

export type SeoFixResult = { ok: boolean; message: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The delegate calls these helpers make; both `prisma` and `tenantDb(agencyId)` fit. */
export type SeoDb = {
  seoFix: {
    findFirst(args: any): Promise<any>;
    updateMany(args: any): Promise<{ count: number }>;
    create(args: any): Promise<any>;
  };
  seoScan: { findFirst(args: any): Promise<any>; create(args: any): Promise<any> };
  seoFixConfig: { upsert(args: any): Promise<any> };
  clientAccount: { findFirst(args: any): Promise<any> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export const SEO_NOT_FOUND = "Not found";
export const SEO_ALREADY_HANDLED = "Already handled";
export const ONLY_OPEN_DONE = "Only open fixes can be marked done.";
export const ONLY_OPEN_SKIP = "Only open fixes can be skipped.";
export const ONLY_SKIPPED_REOPEN = "Only skipped fixes can be reopened.";
export const OPEN_TWIN = "There's already an open fix like this for this page.";
export const SKIP_REASONS: SeoSkipReason[] = ["WRONG_SERVICE", "CLIENT_SAID_NO", "ALREADY_HANDLED", "BAD_SUGGESTION", "OTHER"];

const NOT_FOUND: SeoFixResult = { ok: false, message: SEO_NOT_FOUND };
const ALREADY: SeoFixResult = { ok: false, message: SEO_ALREADY_HANDLED };

export type FixRow = {
  id: string;
  clientAccountId: string;
  clientName: string;
  type: SeoFixType;
  status: SeoFixStatus;
  pageUrl: string;
  query: string | null;
  expectedGain: number;
  gainLabel: string | null;
  liveCheck: SeoLiveCheck | null;
  createdAt: string;
  doneAt: string | null;
  result: { deltaClicks: number; deltaCtr: number; deltaPosition: number } | null;
};

export type FixDetail = FixRow & {
  pageUrlNormalized: string;
  evidence: Record<string, unknown>;
  current: Record<string, unknown>;
  draft: Record<string, unknown>;
  history: { draft: Record<string, unknown>; replacedAt: string; note: string | null }[];
  plugin: SeoPlugin;
  steps: string[];
  skipReason: SeoSkipReason | null;
  skipNote: string | null;
  baseline: Record<string, number> | null;
  resultFull: Record<string, unknown> | null;
  regenerating: boolean;
  lastRegenerateFailed: boolean;
};

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** A fix row (with its client's name) as the queue shows it. */
export function fixRowOf(r: SeoFix, clientName: string): FixRow {
  return {
    id: r.id,
    clientAccountId: r.clientAccountId,
    clientName,
    type: r.type,
    status: r.status,
    pageUrl: r.pageUrlRaw,
    query: r.query,
    expectedGain: r.expectedGain,
    gainLabel: gainLabelFor(r.type, r.gainLabel, (r.evidence ?? {}) as Record<string, unknown>),
    liveCheck: r.liveCheck,
    createdAt: iso(r.createdAt)!,
    doneAt: iso(r.doneAt),
    result: (r.result as FixRow["result"]) ?? null,
  };
}

/** One fix for the panel, read through `db`; null when `db` can't see it. */
export async function loadSeoFixDetailWith(db: SeoDb, fixId: string, where: Record<string, unknown> = {}): Promise<FixDetail | null> {
  const r = await db.seoFix.findFirst({ where: { id: fixId, ...where }, include: { clientAccount: { select: { businessName: true } } } });
  if (!r) return null;
  const regen = await db.seoScan.findFirst({
    where: { fixId, kind: "REGENERATE" },
    orderBy: { startedAt: "desc" },
    select: { status: true, startedAt: true },
  });
  const plugin = (r.plugin as SeoPlugin) ?? null;
  return {
    ...fixRowOf(r, r.clientAccount.businessName),
    pageUrlNormalized: r.pageUrl,
    resultFull: (r.result as Record<string, unknown>) ?? null,
    evidence: (r.evidence ?? {}) as Record<string, unknown>,
    current: (r.current ?? {}) as Record<string, unknown>,
    draft: (r.draft ?? {}) as Record<string, unknown>,
    history: (r.history ?? []) as FixDetail["history"],
    plugin,
    steps: howToApply(r.type, plugin),
    skipReason: r.skipReason,
    skipNote: r.skipNote,
    baseline: (r.baseline as Record<string, number>) ?? null,
    regenerating: regen?.status === "RUNNING" && new Date(regen.startedAt).getTime() > Date.now() - SCAN_STALE_MS,
    lastRegenerateFailed: regen?.status === "FAILED",
  };
}

async function visibleFix(db: SeoDb, fixId: string): Promise<SeoFix | null> {
  if (typeof fixId !== "string" || !fixId) return null;
  return db.seoFix.findFirst({ where: { id: fixId } });
}

/**
 * Mark an open fix done, then check the page is updated. `opts.baseline` stores the fix's 28-day
 * page metrics (the team path's existing read); without it nothing is read and no baseline is kept.
 */
export async function markSeoFixDoneWith(
  db: SeoDb,
  fixId: string,
  userId: string,
  opts: { baseline?: (fix: SeoFix) => Promise<Prisma.InputJsonValue | undefined> } = {},
): Promise<SeoFixResult> {
  const fix = await visibleFix(db, fixId);
  if (!fix) return NOT_FOUND;
  if (fix.status !== "OPEN") return { ok: false, message: ONLY_OPEN_DONE };
  const baseline = opts.baseline ? await opts.baseline(fix).catch(() => undefined) : undefined;
  const claim = await db.seoFix.updateMany({
    where: { id: fixId, status: "OPEN" },
    data: {
      status: "DONE",
      doneById: userId,
      doneAt: new Date(),
      liveCheck: fix.type === "CHECK_INDEXING" ? null : "PENDING",
      liveCheckTries: 0,
      ...(baseline ? { baseline } : {}),
    },
  });
  if (claim.count !== 1) return ALREADY;
  if (fix.type !== "CHECK_INDEXING") void verifyDoneFix(fixId).catch((e) => console.error("[seo-autopilot] live check", fixId, e));
  return { ok: true, message: "Marked done. We'll check the page and report the results in about 5 weeks." };
}

/** Skip an open fix with a reason (fed back to the agent next time). */
export async function skipSeoFixWith(db: SeoDb, fixId: string, reason: SeoSkipReason, note?: string): Promise<SeoFixResult> {
  const fix = await visibleFix(db, fixId);
  if (!fix) return NOT_FOUND;
  if (!SKIP_REASONS.includes(reason)) return { ok: false, message: "Pick a reason." };
  const n = (typeof note === "string" ? note.trim() : "") || null;
  if (reason === "OTHER" && !n) return { ok: false, message: "Add a short note for Other." };
  if (n && n.length > 300) return { ok: false, message: "Keep the note under 300 characters." };
  if (fix.status !== "OPEN") return { ok: false, message: ONLY_OPEN_SKIP };
  const claim = await db.seoFix.updateMany({
    where: { id: fixId, status: "OPEN" },
    data: { status: "SKIPPED", skipReason: reason, skipNote: n },
  });
  if (claim.count !== 1) return ALREADY;
  return { ok: true, message: "Skipped. The reason is noted for next time." };
}

/** Put a skipped fix back in the queue, unless an open fix for the same page and type exists. */
export async function reopenSeoFixWith(db: SeoDb, fixId: string): Promise<SeoFixResult> {
  const fix = await visibleFix(db, fixId);
  if (!fix) return NOT_FOUND;
  if (fix.status !== "SKIPPED") return { ok: false, message: ONLY_SKIPPED_REOPEN };
  const twin = await db.seoFix.findFirst({
    where: { clientAccountId: fix.clientAccountId, pageUrl: fix.pageUrl, type: fix.type, status: "OPEN" },
    select: { id: true },
  });
  if (twin) return { ok: false, message: OPEN_TWIN };
  let claim: { count: number };
  try {
    claim = await db.seoFix.updateMany({
      where: { id: fixId, status: "SKIPPED" },
      data: { status: "OPEN", skipReason: null, skipNote: null },
    });
  } catch (e) {
    // The partial unique index (one OPEN fix per client + page + type): a twin opened meanwhile.
    if ((e as { code?: string })?.code === "P2002") return { ok: false, message: OPEN_TWIN };
    throw e;
  }
  if (claim.count !== 1) return ALREADY;
  // Reopened to redo it: a "not live" problem on it is no longer open.
  await reconcileAfterFix([`seofix:${fixId}`]);
  return { ok: true, message: "Reopened." };
}

/** Switch a client's weekly scan on or off. Only `enabled`: the cap is the team's. */
export async function setSeoFixEnabledWith(db: SeoDb, clientAccountId: string, enabled: boolean): Promise<SeoFixResult> {
  if (typeof clientAccountId !== "string" || !clientAccountId) return NOT_FOUND;
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!client) return NOT_FOUND;
  await db.seoFixConfig.upsert({
    where: { clientAccountId },
    create: { clientAccountId, enabled },
    update: { enabled },
  });
  return { ok: true, message: "Saved." };
}

/** What an agent proposes as an SEO fix (the `seo_fix` action payload). */
export type SeoFixActionInput = ActionPayloadMap["seo_fix"];

export const OFF_SITE = "That page isn't on this client's website.";
export const CLIENT_UNREADABLE = "This client's details couldn't be read right now. Try again.";

/** The draft the queue stores: the payload without its routing fields. */
function draftOf(input: SeoFixActionInput): Record<string, unknown> {
  if (input.type === "TITLE_META") {
    const { title, metaDescription, altTitle, altMetaDescription, why } = input;
    return { title, metaDescription, altTitle, altMetaDescription, why };
  }
  const { jsonLd, notes, missingFacts } = input;
  return { jsonLd, notes, missingFacts };
}

type ClientFacts = Facts;

/** submit.ts is loaded on demand: it pulls the client-context and queue modules the portal pages don't need. */
const submit = () => import("./submit");

/** The page host check (once, here: a scheme-less client website reads as https), then the validators. */
async function draftErrorsWith(facts: ClientFacts, input: SeoFixActionInput): Promise<string[]> {
  const site = siteHost(facts.website);
  if (!site || siteHost(input.pageUrl) !== site) return [OFF_SITE];
  const { validateDraft } = await submit();
  return validateDraft(input.type, draftOf(input), input.type === "TITLE_META" ? (input.query ?? null) : null, facts);
}

/**
 * The feature's own validators (lengths, house copy rules, schema facts) for an agent's draft, with
 * the client's facts. Used before staff see the action, so the agent can fix its copy first.
 */
export async function seoFixDraftErrors(clientAccountId: string, input: SeoFixActionInput): Promise<string[]> {
  let facts: ClientFacts;
  try {
    ({ facts } = await (await submit()).loadClient(clientAccountId));
  } catch (e) {
    console.error("[seo-fix-actions] loading the client's facts failed:", e instanceof Error ? e.message : String(e));
    return [CLIENT_UNREADABLE];
  }
  return draftErrorsWith(facts, input);
}

/**
 * Adds an agent's approved SEO fix to the client's queue as an OPEN fix (never applied to the site).
 * Proves the client through `db`, then the feature key, the page host, the validators and the open twin.
 * The fix sits under an AGENT scan, which the scan views ignore.
 */
export async function createSeoFixFromDraftWith(
  db: SeoDb,
  clientAccountId: string,
  input: SeoFixActionInput,
  userId: string,
): Promise<{ ok: true; fixId: string } | { ok: false; error: string }> {
  const client = typeof clientAccountId === "string" && clientAccountId
    ? await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } })
    : null;
  if (!client) return { ok: false, error: SEO_NOT_FOUND };
  const blocked = await featureBlockFor(clientAccountId, ["tool:seo-fixes"], "SEO Fixes");
  if (blocked) return { ok: false, error: blocked };

  const { facts } = await (await submit()).loadClient(clientAccountId);
  const errors = await draftErrorsWith(facts, input);
  if (errors.length) return { ok: false, error: errors.join("; ") };

  const pageUrl = normalizePageUrl(input.pageUrl);
  const twin = await db.seoFix.findFirst({ where: { clientAccountId, pageUrl, type: input.type, status: "OPEN" }, select: { id: true } });
  if (twin) return { ok: false, error: OPEN_TWIN };

  // Best effort: the live title and description for the "current" side, and the SEO plugin for the steps.
  let current: Record<string, unknown> = {};
  let plugin: SeoPlugin = null;
  try {
    const read = await readPage(input.pageUrl);
    if (read.status === "ok") {
      plugin = read.head.plugin;
      current = input.type === "TITLE_META" ? { title: read.head.title, metaDescription: read.head.metaDescription } : {};
    }
  } catch {
    /* an unreadable page still gets its fix */
  }

  const now = new Date();
  const scan = await db.seoScan.create({
    data: { clientAccountId, kind: "AGENT", status: "DONE", types: [input.type], createdById: userId, finishedAt: now, message: "Added by an agent" },
    select: { id: true },
  });
  try {
    const fix = await db.seoFix.create({
      data: {
        clientAccountId,
        scanId: scan.id,
        type: input.type,
        status: "OPEN",
        pageUrl,
        pageUrlRaw: input.pageUrl,
        query: input.type === "TITLE_META" ? (input.query ?? null) : null,
        evidence: { source: "agent" },
        current: current as Prisma.InputJsonValue,
        draft: draftOf(input) as Prisma.InputJsonValue,
        expectedGain: 0,
        plugin,
      },
      select: { id: true },
    });
    return { ok: true, fixId: fix.id };
  } catch (e) {
    // The partial unique index (one OPEN fix per client + page + type): a twin opened meanwhile.
    if ((e as { code?: string })?.code === "P2002") return { ok: false, error: OPEN_TWIN };
    throw e;
  }
}
