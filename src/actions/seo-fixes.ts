"use server";

// Tools → SEO Fixes. Every team role views, scans, marks done, skips and
// regenerates; only admins/managers change a client's cap or switch it off.
import { clientHasFeature, featureClientWhere } from "@/lib/agencies/features";
import { getAgencyScope, scopedClientIds, viaClientScope } from "@/lib/agencies/scope";
import { revalidatePath } from "next/cache";
import type { Prisma, SeoFixStatus, SeoFixType, SeoLiveCheck, SeoSkipReason } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { startSeoScan } from "@/lib/seo-autopilot/scan";
import { startRegenerate } from "@/lib/seo-autopilot/regenerate";
import { verifyDoneFix } from "@/lib/seo-autopilot/followups";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { fetchPageMetrics } from "@/lib/seo-autopilot/gsc";
import { checkAutopilotRunAllowed } from "@/lib/seo-autopilot/limits";
import { autopilotClients } from "@/lib/seo-autopilot/fanout";
import { gainLabelFor, howToApply } from "@/lib/seo-autopilot/instructions";
import type { SeoPlugin } from "@/lib/seo-autopilot/page-reader";
import { DEFAULT_CAP, MAX_CAP, MIN_CAP, NO_SERVICES_MESSAGE, OPEN_LIMIT, SCAN_STALE_MS } from "@/lib/seo-autopilot/constants";

const PATH = "/tools/seo-fixes";
const DAY = 86_400_000;
type Result = { ok: boolean; message: string };

const canManage = (role: string) => role === "ADMIN" || role === "MANAGER";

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

export async function listSeoFixes(filter: {
  clientAccountId?: string;
  type?: SeoFixType;
  status?: SeoFixStatus;
}): Promise<{ rows: FixRow[]; strip: { open: number; doneThisMonth: number; openGain: number } }> {
  await requireAdminOrManager();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const scope = await getAgencyScope();
  // White-label clients only count when their agency has this tool.
  const agencyScope = { clientAccount: { ...viaClientScope(scope).clientAccount, ...featureClientWhere("tool:seo-fixes") } };
  const [rows, openAgg, doneThisMonth] = await Promise.all([
    prisma.seoFix.findMany({
      where: {
        ...agencyScope,
        status: filter.status ?? "OPEN",
        ...(filter.clientAccountId ? { clientAccountId: filter.clientAccountId } : {}),
        ...(filter.type ? { type: filter.type } : {}),
      },
      orderBy: filter.status && filter.status !== "OPEN" ? { updatedAt: "desc" } : { expectedGain: "desc" },
      take: 300,
      include: { clientAccount: { select: { businessName: true } } },
    }),
    // Only title/meta gains are monthly click estimates; schema and refresh gains are other units.
    prisma.seoFix.aggregate({ where: { ...agencyScope, status: "OPEN", type: "TITLE_META" }, _sum: { expectedGain: true } }),
    prisma.seoFix.count({ where: { ...agencyScope, status: "DONE", doneAt: { gte: monthStart } } }),
  ]);
  const open = await prisma.seoFix.count({ where: { ...agencyScope, status: "OPEN" } });
  return {
    rows: rows.map((r) => ({
      id: r.id,
      clientAccountId: r.clientAccountId,
      clientName: r.clientAccount.businessName,
      type: r.type,
      status: r.status,
      pageUrl: r.pageUrlRaw,
      query: r.query,
      expectedGain: r.expectedGain,
      gainLabel: gainLabelFor(r.type, r.gainLabel, (r.evidence ?? {}) as Record<string, unknown>),
      liveCheck: r.liveCheck,
      createdAt: r.createdAt.toISOString(),
      doneAt: r.doneAt?.toISOString() ?? null,
      result: (r.result as FixRow["result"]) ?? null,
    })),
    strip: { open, doneThisMonth, openGain: openAgg._sum.expectedGain ?? 0 },
  };
}

export type SeoClientRow = {
  id: string;
  businessName: string;
  enabled: boolean;
  cap: number;
  open: number;
  done28d: number;
  openGain: number;
  lastScanAt: string | null;
  scanning: boolean;
  lastScanMessage: string | null;
  lastScanFailed: boolean;
  paused: boolean;
  unreadablePages: number;
  /** Last scan stopped because the client has no "Services we perform". */
  needsServices: boolean;
};

export async function listSeoClients(): Promise<{
  rows: SeoClientRow[];
  canManage: boolean;
  isAdmin: boolean;
  usage: { used: number; cap: number };
}> {
  const { role } = await requireAdminOrManager();
  const inScope = await scopedClientIds(await getAgencyScope());
  const clients = (await autopilotClients({ includeDisabled: true })).filter((c) => !inScope || inScope.has(c.id));
  const ids = clients.map((c) => c.id);
  const since28 = new Date(Date.now() - 28 * DAY);
  const [configs, openGroups, doneGroups, scans, usage] = await Promise.all([
    prisma.seoFixConfig.findMany({ where: { clientAccountId: { in: ids } } }),
    prisma.seoFix.groupBy({ by: ["clientAccountId"], where: { clientAccountId: { in: ids }, status: "OPEN" }, _count: { _all: true } }),
    prisma.seoFix.groupBy({ by: ["clientAccountId"], where: { clientAccountId: { in: ids }, status: "DONE", doneAt: { gte: since28 } }, _count: { _all: true } }),
    prisma.seoScan.findMany({
      where: { clientAccountId: { in: ids }, kind: "SCAN" },
      orderBy: { startedAt: "desc" },
      distinct: ["clientAccountId"],
      select: { clientAccountId: true, status: true, message: true, startedAt: true },
    }),
    checkAutopilotRunAllowed(),
  ]);
  // Est. gain is clicks/mo: title/meta only (schema and refresh gains are other units).
  const gainGroups = await prisma.seoFix.groupBy({
    by: ["clientAccountId"],
    where: { clientAccountId: { in: ids }, status: "OPEN", type: "TITLE_META" },
    _sum: { expectedGain: true },
  });
  const gain = new Map(gainGroups.map((g) => [g.clientAccountId, g._sum.expectedGain ?? 0]));
  const cfg = new Map(configs.map((c) => [c.clientAccountId, c]));
  const open = new Map(openGroups.map((g) => [g.clientAccountId, g]));
  const done = new Map(doneGroups.map((g) => [g.clientAccountId, g._count._all]));
  const last = new Map(scans.map((s) => [s.clientAccountId, s]));
  const fresh = Date.now() - SCAN_STALE_MS;
  return {
    rows: clients.map((c) => {
      const o = open.get(c.id);
      const s = last.get(c.id);
      const openCount = o?._count._all ?? 0;
      return {
        id: c.id,
        businessName: c.businessName,
        enabled: c.enabled,
        cap: cfg.get(c.id)?.cap ?? DEFAULT_CAP,
        open: openCount,
        done28d: done.get(c.id) ?? 0,
        openGain: gain.get(c.id) ?? 0,
        lastScanAt: cfg.get(c.id)?.lastScanAt?.toISOString() ?? null,
        scanning: !!s && s.status === "RUNNING" && s.startedAt.getTime() > fresh,
        lastScanMessage: s?.message ?? null,
        lastScanFailed: s?.status === "FAILED",
        paused: openCount >= OPEN_LIMIT,
        unreadablePages: cfg.get(c.id)?.unreadablePages ?? 0,
        // Older scans stored "Add the client's services first…".
        needsServices:
          s?.status === "FAILED" &&
          (s.message === NO_SERVICES_MESSAGE || !!s.message?.startsWith("Add the client's services first")),
      };
    }),
    canManage: canManage(role),
    isAdmin: role === "ADMIN",
    usage: { used: usage.used, cap: usage.cap },
  };
}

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

export async function getSeoFix(id: string): Promise<FixDetail | null> {
  await requireAdminOrManager();
  const r = await prisma.seoFix.findUnique({ where: { id }, include: { clientAccount: { select: { businessName: true } } } });
  if (!r) return null;
  const regen = await prisma.seoScan.findFirst({
    where: { fixId: id, kind: "REGENERATE" },
    orderBy: { startedAt: "desc" },
    select: { status: true, startedAt: true },
  });
  const plugin = (r.plugin as SeoPlugin) ?? null;
  return {
    id: r.id,
    clientAccountId: r.clientAccountId,
    clientName: r.clientAccount.businessName,
    type: r.type,
    status: r.status,
    pageUrl: r.pageUrlRaw,
    pageUrlNormalized: r.pageUrl,
    query: r.query,
    expectedGain: r.expectedGain,
    gainLabel: gainLabelFor(r.type, r.gainLabel, (r.evidence ?? {}) as Record<string, unknown>),
    liveCheck: r.liveCheck,
    createdAt: r.createdAt.toISOString(),
    doneAt: r.doneAt?.toISOString() ?? null,
    result: (r.result as FixRow["result"]) ?? null,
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
    regenerating: regen?.status === "RUNNING" && regen.startedAt.getTime() > Date.now() - SCAN_STALE_MS,
    lastRegenerateFailed: regen?.status === "FAILED",
  };
}

export async function scanClientNow(clientAccountId: string, types: SeoFixType[]): Promise<Result> {
  const { userId } = await requireAdminOrManager();
  if (!types.length) return { ok: false, message: "Pick at least one fix type." };
  if (!(await clientHasFeature(clientAccountId, "tool:seo-fixes"))) {
    return { ok: false, message: "SEO Fixes isn't turned on for this client's agency." };
  }
  const r = await startSeoScan({ clientAccountId, trigger: "MANUAL", types, userId });
  revalidatePath(PATH);
  return r;
}

export async function markSeoFixDone(id: string): Promise<Result> {
  const { userId } = await requireAdminOrManager();
  const fix = await prisma.seoFix.findUnique({ where: { id } });
  if (!fix || fix.status !== "OPEN") return { ok: false, message: "Only open fixes can be marked done." };
  const now = new Date();
  let baseline: Prisma.InputJsonValue | undefined;
  const client = await prisma.clientAccount.findUnique({ where: { id: fix.clientAccountId }, select: { magnetClientId: true } });
  if (client?.magnetClientId) {
    baseline = await fetchPageMetrics(
      client.magnetClientId,
      fix.pageUrl,
      new Date(now.getTime() - 28 * DAY),
      now,
      fix.type === "TITLE_META" ? fix.query : null
    ).catch(() => undefined);
  }
  await prisma.seoFix.update({
    where: { id },
    data: {
      status: "DONE",
      doneById: userId,
      doneAt: now,
      liveCheck: fix.type === "CHECK_INDEXING" ? null : "PENDING",
      liveCheckTries: 0,
      ...(baseline ? { baseline } : {}),
    },
  });
  if (fix.type !== "CHECK_INDEXING") void verifyDoneFix(id).catch((e) => console.error("[seo-autopilot] live check", id, e));
  revalidatePath(PATH);
  return { ok: true, message: "Marked done. We'll check the page and report the results in about 5 weeks." };
}

const SKIP_REASONS: SeoSkipReason[] = ["WRONG_SERVICE", "CLIENT_SAID_NO", "ALREADY_HANDLED", "BAD_SUGGESTION", "OTHER"];

export async function skipSeoFix(id: string, reason: SeoSkipReason, note?: string): Promise<Result> {
  await requireAdminOrManager();
  if (!SKIP_REASONS.includes(reason)) return { ok: false, message: "Pick a reason." };
  const n = note?.trim() || null;
  if (reason === "OTHER" && !n) return { ok: false, message: "Add a short note for Other." };
  if (n && n.length > 300) return { ok: false, message: "Keep the note under 300 characters." };
  const fix = await prisma.seoFix.findUnique({ where: { id } });
  if (!fix || fix.status !== "OPEN") return { ok: false, message: "Only open fixes can be skipped." };
  await prisma.seoFix.update({ where: { id }, data: { status: "SKIPPED", skipReason: reason, skipNote: n } });
  revalidatePath(PATH);
  return { ok: true, message: "Skipped. Claude will take the reason into account next time." };
}

export async function reopenSeoFix(id: string): Promise<Result> {
  await requireAdminOrManager();
  const fix = await prisma.seoFix.findUnique({ where: { id } });
  if (!fix || fix.status !== "SKIPPED") return { ok: false, message: "Only skipped fixes can be reopened." };
  const dupe = await prisma.seoFix.findFirst({
    where: { clientAccountId: fix.clientAccountId, pageUrl: fix.pageUrl, type: fix.type, status: "OPEN" },
    select: { id: true },
  });
  if (dupe) return { ok: false, message: "There's already an open fix like this for this page." };
  await prisma.seoFix.update({ where: { id }, data: { status: "OPEN", skipReason: null, skipNote: null } });
  // Reopened to redo it: a "not live" problem on it is no longer open.
  await reconcileAfterFix([`seofix:${id}`]);
  revalidatePath(PATH);
  return { ok: true, message: "Reopened." };
}

export async function regenerateSeoFix(id: string, note?: string): Promise<Result> {
  const { userId } = await requireAdminOrManager();
  const r = await startRegenerate(id, note?.trim() || null, userId);
  revalidatePath(PATH);
  return r;
}

export async function updateSeoFixConfig(clientAccountId: string, input: { enabled?: boolean; cap?: number }): Promise<Result> {
  const { role } = await requireAdminOrManager();
  if (!canManage(role)) return { ok: false, message: "Only admins and managers can change this." };
  const update: { enabled?: boolean; cap?: number } = {};
  if (input.cap !== undefined) update.cap = Math.min(MAX_CAP, Math.max(MIN_CAP, Math.round(input.cap)));
  if (input.enabled !== undefined) update.enabled = input.enabled;
  await prisma.seoFixConfig.upsert({
    where: { clientAccountId },
    create: { clientAccountId, ...update },
    update,
  });
  revalidatePath(PATH);
  return { ok: true, message: "Saved." };
}

/** Admin: how many Autopilot sidecar runs (scans + regenerates) may start per PHT day. */
export async function updateSeoAutopilotDailyCap(cap: number): Promise<Result> {
  const { role } = await requireAdminOrManager();
  if (role !== "ADMIN") return { ok: false, message: "Only admins can change the daily limit." };
  const value = Math.min(200, Math.max(1, Math.round(Number(cap) || 1)));
  await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", seoAutopilotDailyRunCap: value },
    update: { seoAutopilotDailyRunCap: value },
  });
  revalidatePath(PATH);
  return { ok: true, message: `Daily limit set to ${value} runs.` };
}

export type ResultsByType = { type: SeoFixType; count: number; measured: number; medianCtrDelta: number | null; totalClickDelta: number };

export async function getSeoResults(): Promise<{ byType: ResultsByType[] }> {
  await requireAdminOrManager();
  const done = await prisma.seoFix.findMany({ where: { status: "DONE" }, select: { type: true, result: true } });
  const types: SeoFixType[] = ["TITLE_META", "SCHEMA", "REFRESH", "CHECK_INDEXING"];
  return {
    byType: types.map((type) => {
      const rows = done.filter((d) => d.type === type);
      const measured = rows.map((r) => r.result as { deltaClicks: number; deltaCtr: number } | null).filter((r): r is { deltaClicks: number; deltaCtr: number } => !!r);
      const ctrs = measured.map((m) => m.deltaCtr).sort((a, b) => a - b);
      const median = ctrs.length ? (ctrs.length % 2 ? ctrs[(ctrs.length - 1) / 2] : (ctrs[ctrs.length / 2 - 1] + ctrs[ctrs.length / 2]) / 2) : null;
      return {
        type,
        count: rows.length,
        measured: measured.length,
        medianCtrDelta: median,
        totalClickDelta: measured.reduce((s, m) => s + m.deltaClicks, 0),
      };
    }),
  };
}
