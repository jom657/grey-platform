"use server";

import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
import type { HighlightStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { HIGHLIGHTS_KEY } from "@/lib/highlights/constants";
import { getMagnetClient } from "@/lib/magnet/queries";
import { expireStaleDrafts, requestHighlightDraft } from "@/lib/highlights/draft";
import { factsToLines } from "@/lib/highlights/lines";
import { finishedMonths, monthLabel } from "@/lib/highlights/month";
import { validateParagraphs } from "@/lib/highlights/validate";
import { BLOCKS, type Block, type MonthFacts, type Paragraphs } from "@/lib/highlights/types";

/**
 * Monthly Highlights in Project → Analytics. Reads are client-safe: CLIENT
 * users only ever get APPROVED months and never drafts, errors or team notes.
 * Every write is team-only.
 */

export type HighlightMonth = { month: string; label: string; status: HighlightStatus | "NONE" };

export type HighlightReport = {
  month: string;
  label: string;
  status: HighlightStatus;
  businessName: string;
  lines: Record<Block, string[]>;
  /** Team edits when present, else the AI draft. */
  paragraphs: Paragraphs;
  /** The untouched AI draft (team only). */
  aiParagraphs: Paragraphs | null;
  error: string | null;
  teamNote: string | null;
  approvedAt: string | null;
  industryUpdate: string | null;
};

export type ReportBrief = {
  goal: string | null;
  strategy: string | null;
  roadblocks: string | null;
  notes: string | null;
};

export type HighlightsView = {
  canEdit: boolean;
  canEditNews: boolean;
  brief: ReportBrief;
  months: HighlightMonth[];
  report: HighlightReport | null;
  /** The selected month's Google news, for the team's editor even before a
   *  draft exists. Always null for clients (they get it inside an approved report). */
  news: string | null;
};

type Result = { ok: true } | { ok: false; error: string };
const NOT_ALLOWED = { ok: false as const, error: "Not allowed" };
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const EMPTY: Paragraphs = { website: null, search: null, keywords: null, gbp: null };
const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

function asParagraphs(v: unknown): Paragraphs | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const out = { ...EMPTY };
  for (const b of BLOCKS) out[b] = typeof r[b] === "string" ? (r[b] as string) : null;
  return out;
}

/** Team access to a linked project, else an error result. */
async function teamScope(projectId: string) {
  const a = await requireProjectAnalyticsAccess(projectId);
  if (a.isClient) return { ok: false as const, error: NOT_ALLOWED };
  if (a.magnetClientId == null) return { ok: false as const, error: { ok: false as const, error: "No analytics client linked" } };
  return { ok: true as const, access: a, magnetClientId: a.magnetClientId };
}

export async function getHighlights(
  projectId: string,
  month?: string
): Promise<HighlightsView | { state: "unlinked" }> {
  const a = await requireProjectAnalyticsAccess(projectId);
  if (a.magnetClientId == null) return { state: "unlinked" };
  const id = a.magnetClientId;
  await expireStaleDrafts();

  const [briefRow, rows, client] = await Promise.all([
    prisma.clientReportBrief.findUnique({
      where: { magnetClientId: id },
      select: { goal: true, strategy: true, roadblocks: true, notes: true },
    }),
    prisma.monthlyHighlight.findMany({
      where: { magnetClientId: id, ...(a.isClient ? { status: "APPROVED" } : {}) },
      select: { month: true, status: true },
      orderBy: { month: "desc" },
    }),
    getMagnetClient(id),
  ]);
  const statusOf = new Map(rows.map((r) => [r.month, r.status as HighlightStatus]));

  const months: HighlightMonth[] = a.isClient
    ? rows
        .filter((r) => r.status === "APPROVED") // also filtered in the query; never trust one guard
        .map((r) => ({ month: r.month, label: monthLabel(r.month), status: r.status as HighlightStatus }))
    : // The last 12 finished months, plus any older month that was saved.
      [...new Set([...finishedMonths(new Date(), 12), ...rows.map((r) => r.month)])]
        .sort((a, b) => (a < b ? 1 : -1))
        .map((m) => ({ month: m, label: monthLabel(m), status: statusOf.get(m) ?? "NONE" }));

  const selected = month && MONTH_RE.test(month) ? month : months[0]?.month;
  let report: HighlightReport | null = null;
  let newsBody: string | null = null;
  if (selected) {
    const [row, news] = await Promise.all([
      prisma.monthlyHighlight.findUnique({
        where: { magnetClientId_month: { magnetClientId: id, month: selected } },
      }),
      prisma.industryUpdate.findUnique({ where: { month: selected }, select: { body: true } }),
    ]);
    newsBody = news?.body ?? null;
    const visible = row && (!a.isClient || row.status === "APPROVED");
    if (visible && row.facts) {
      const facts = row.facts as unknown as MonthFacts;
      const ai = asParagraphs(row.paragraphs);
      report = {
        month: selected,
        label: monthLabel(selected),
        status: row.status as HighlightStatus,
        businessName: facts.businessName,
        lines: factsToLines(facts),
        paragraphs: asParagraphs(row.edited) ?? ai ?? EMPTY,
        aiParagraphs: a.isClient ? null : ai,
        error: a.isClient ? null : row.error,
        teamNote: a.isClient ? null : row.teamNote,
        approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
        industryUpdate: newsBody,
      };
    } else if (visible || (!a.isClient && row)) {
      // A month still drafting or failed has no facts yet: show its status only.
      report = {
        month: selected,
        label: monthLabel(selected),
        status: row!.status as HighlightStatus,
        businessName: client?.business_name ?? client?.client_name ?? "",
        lines: { website: [], search: [], keywords: [], gbp: [] },
        paragraphs: EMPTY,
        aiParagraphs: null,
        error: a.isClient ? null : row!.error,
        teamNote: a.isClient ? null : row!.teamNote,
        approvedAt: null,
        industryUpdate: null,
      };
    }
  }

  return {
    canEdit: !a.isClient,
    canEditNews: a.role === "ADMIN" || a.role === "MANAGER",
    brief: {
      goal: clean(briefRow?.goal),
      strategy: clean(briefRow?.strategy),
      roadblocks: clean(briefRow?.roadblocks),
      notes: clean(briefRow?.notes),
    },
    months,
    report,
    news: a.isClient ? null : newsBody,
  };
}

export async function saveReportBrief(projectId: string, brief: ReportBrief): Promise<Result> {
  const s = await teamScope(projectId);
  if (!s.ok) return s.error;
  const data = {
    goal: clean(brief.goal),
    strategy: clean(brief.strategy),
    roadblocks: clean(brief.roadblocks),
    notes: clean(brief.notes),
    updatedById: s.access.userId,
  };
  await prisma.clientReportBrief.upsert({
    where: { magnetClientId: s.magnetClientId },
    create: { magnetClientId: s.magnetClientId, ...data },
    update: data,
  });
  return { ok: true };
}

export async function draftHighlights(
  projectId: string,
  month: string,
  note?: string
): Promise<{ ok: true; started: boolean } | { ok: false; error: string }> {
  const s = await teamScope(projectId);
  if (!s.ok) return s.error;
  if (!MONTH_RE.test(month) || !finishedMonths(new Date(), 12).includes(month)) {
    return { ok: false, error: "Pick a finished month" };
  }
  try {
    const r = await requestHighlightDraft(s.magnetClientId, month, { note });
    return { ok: true, started: r.started };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveHighlightEdits(projectId: string, month: string, edited: Paragraphs): Promise<Result> {
  const s = await teamScope(projectId);
  if (!s.ok) return s.error;
  const row = await prisma.monthlyHighlight.findUnique({
    where: { magnetClientId_month: { magnetClientId: s.magnetClientId, month } },
    select: { id: true, status: true, facts: true },
  });
  // A FAILED month that has its facts can be written by hand; saving makes it READY.
  const editable = row && row.facts && (row.status === "READY" || row.status === "FAILED");
  if (!editable) return { ok: false, error: "Only a draft that's ready or failed can be edited" };
  const text = asParagraphs(edited) ?? EMPTY;
  const errors = validateParagraphs(text, row.facts as unknown as MonthFacts);
  if (errors.length) return { ok: false, error: errors.join("; ") };
  const res = await prisma.monthlyHighlight.updateMany({
    where: { id: row.id, status: { in: ["READY", "FAILED"] } },
    data: { edited: text as unknown as object, status: "READY", error: null },
  });
  return res.count ? { ok: true } : { ok: false, error: "This month changed, reload and try again" };
}

export async function approveHighlights(projectId: string, month: string): Promise<Result> {
  const s = await teamScope(projectId);
  if (!s.ok) return s.error;
  const res = await prisma.monthlyHighlight.updateMany({
    where: { magnetClientId: s.magnetClientId, month, status: "READY" },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: s.access.userId },
  });
  return res.count ? { ok: true } : { ok: false, error: "Only a draft that's ready can be approved" };
}

export async function unapproveHighlights(projectId: string, month: string): Promise<Result> {
  const s = await teamScope(projectId);
  if (!s.ok) return s.error;
  const res = await prisma.monthlyHighlight.updateMany({
    where: { magnetClientId: s.magnetClientId, month, status: "APPROVED" },
    data: { status: "READY", approvedAt: null, approvedById: null },
  });
  return res.count ? { ok: true } : { ok: false, error: "This month isn't approved" };
}

/** Shared by every client's report for that month. ADMIN/MANAGER only. */
export async function saveIndustryUpdate(projectId: string, month: string, body: string): Promise<Result> {
  const a = await requireProjectAnalyticsAccess(projectId);
  if (a.role !== "ADMIN" && a.role !== "MANAGER") return NOT_ALLOWED;
  if (!MONTH_RE.test(month)) return { ok: false, error: "Pick a month" };
  const text = body.trim();
  await prisma.industryUpdate.upsert({
    where: { month },
    create: { month, body: text, updatedById: a.userId },
    update: { body: text, updatedById: a.userId },
  });
  return { ok: true };
}

// ── Automations → Monthly highlights → Review ───────────────────────────────

export type HighlightReviewRow = {
  clientAccountId: string;
  businessName: string;
  projectId: string | null;
  status: HighlightStatus | "NONE";
  draftedAt: string | null;
  approvedAt: string | null;
  error: string | null;
};

/** Every enrolled client's status for one month (team only), for the review list. */
export async function listHighlightReview(month?: string): Promise<{
  month: string;
  months: { month: string; label: string }[];
  rows: HighlightReviewRow[];
  counts: Record<HighlightStatus | "NONE", number>;
}> {
  await requireAdminOrManager();
  const months = finishedMonths(new Date(), 12).map((m) => ({ month: m, label: monthLabel(m) }));
  const selected = month && MONTH_RE.test(month) ? month : months[0].month;

  const automation = await prisma.automation.findUnique({ where: { key: HIGHLIGHTS_KEY }, select: { id: true } });
  const enrolled = automation
    ? await prisma.automationClient.findMany({
        where: { automationId: automation.id, enabled: true, clientAccount: { magnetClientId: { not: null }, ...clientScopeWhere(await getAgencyScope()) } },
        select: {
          clientAccount: {
            select: { id: true, businessName: true, magnetClientId: true, project: { select: { id: true } } },
          },
        },
        orderBy: { clientAccount: { businessName: "asc" } },
      })
    : [];
  const clients = enrolled.map((e) => e.clientAccount);
  const rows = await prisma.monthlyHighlight.findMany({
    where: { month: selected, magnetClientId: { in: clients.map((c) => c.magnetClientId!) } },
    select: { magnetClientId: true, status: true, error: true, draftedAt: true, approvedAt: true },
  });
  const byClient = new Map(rows.map((r) => [r.magnetClientId, r]));

  const counts: Record<HighlightStatus | "NONE", number> = { NONE: 0, DRAFTING: 0, READY: 0, FAILED: 0, APPROVED: 0 };
  const out: HighlightReviewRow[] = clients.map((c) => {
    const r = byClient.get(c.magnetClientId!);
    const status = (r?.status as HighlightStatus | undefined) ?? "NONE";
    counts[status] += 1;
    return {
      clientAccountId: c.id,
      businessName: c.businessName,
      projectId: c.project?.id ?? null,
      status,
      draftedAt: r?.draftedAt ? r.draftedAt.toISOString() : null,
      approvedAt: r?.approvedAt ? r.approvedAt.toISOString() : null,
      error: r?.error ?? null,
    };
  });
  return { month: selected, months, rows: out, counts };
}
