// Storage for monthly client reports. Always through tenantDb(agencyId): another agency's client or
// report is never visible (reads return null, writes throw "Forbidden").
import { tenantDb } from "@/lib/tenant/db";
import { validateMonth } from "@/lib/reports/notes";
import { parseContent, type ReportContentV1 } from "./content";

export class ReportConflictError extends Error {
  constructor() {
    super("This report changed. Reload to see the latest.");
    this.name = "ReportConflictError";
  }
}

export type MonthlyReportRow = {
  id: string;
  clientAccountId: string;
  month: string;
  periodStart: string;
  periodEnd: string;
  status: "DRAFT" | "PUBLISHED";
  content: ReportContentV1;
  aiDraftedAt: string | null;
  aiError: string | null;
  publishedAt: string | null;
  publishedById: string | null;
  sentAt: string | null;
  sentTo: string[];
  sendError: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
};

const day = (d: Date) => d.toISOString().slice(0, 10);
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a Prisma row
function toRow(r: any): MonthlyReportRow {
  return {
    id: r.id,
    clientAccountId: r.clientAccountId,
    month: r.month,
    periodStart: day(r.periodStart),
    periodEnd: day(r.periodEnd),
    status: r.status,
    content: parseContent(r.content),
    aiDraftedAt: iso(r.aiDraftedAt),
    aiError: r.aiError,
    publishedAt: iso(r.publishedAt),
    publishedById: r.publishedById,
    sentAt: iso(r.sentAt),
    sentTo: r.sentTo,
    sendError: r.sendError,
    updatedById: r.updatedById,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

async function assertOwnClient(agencyId: string, clientAccountId: string) {
  const c = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!c) throw new Error("Forbidden");
}

async function ownReport(agencyId: string, id: string) {
  const r = await tenantDb(agencyId).clientMonthlyReport.findFirst({ where: { id } });
  if (!r) throw new Error("Forbidden");
  return r;
}

export async function getMonthlyReport(agencyId: string, clientAccountId: string, month: string): Promise<MonthlyReportRow | null> {
  validateMonth(month);
  const r = await tenantDb(agencyId).clientMonthlyReport.findFirst({ where: { clientAccountId, month } });
  return r ? toRow(r) : null;
}

export async function listMonthlyReports(agencyId: string, clientAccountId: string, months: string[]): Promise<MonthlyReportRow[]> {
  months.forEach(validateMonth);
  const rows = await tenantDb(agencyId).clientMonthlyReport.findMany({
    where: { clientAccountId, month: { in: months } },
    orderBy: { month: "desc" },
  });
  return rows.map(toRow);
}

export async function createDraft(
  agencyId: string,
  clientAccountId: string,
  month: string,
  period: { start: string; end: string },
  content: ReportContentV1,
  meta: { aiDraftedAt: Date | null; aiError: string | null; userId: string | null },
): Promise<MonthlyReportRow> {
  validateMonth(month);
  await assertOwnClient(agencyId, clientAccountId);
  const r = await tenantDb(agencyId).clientMonthlyReport.create({
    data: {
      clientAccountId,
      month,
      periodStart: toDate(period.start),
      periodEnd: toDate(period.end),
      content: parseContent(content) as object,
      aiDraftedAt: meta.aiDraftedAt,
      aiError: meta.aiError,
      updatedById: meta.userId,
    },
  });
  return toRow(r);
}

/**
 * Saves edited content on a DRAFT or PUBLISHED report (a published one is edited in place and keeps `sentAt`).
 * Throws ReportConflictError when `expectedUpdatedAt` is not the row's current updatedAt.
 */
export async function saveDraftContent(
  agencyId: string,
  id: string,
  content: ReportContentV1,
  userId: string | null,
  expectedUpdatedAt: string,
): Promise<MonthlyReportRow> {
  const row = await ownReport(agencyId, id);
  const expected = new Date(expectedUpdatedAt);
  if (Number.isNaN(expected.getTime()) || row.updatedAt.getTime() !== expected.getTime()) throw new ReportConflictError();
  // Conditional update: a concurrent save between the check and here changes updatedAt and matches nothing.
  const res = await tenantDb(agencyId).clientMonthlyReport.updateMany({
    where: { id, updatedAt: row.updatedAt },
    data: { content: parseContent(content) as object, updatedById: userId },
  });
  if (res.count !== 1) throw new ReportConflictError();
  return toRow(await ownReport(agencyId, id));
}

export const saveContent = saveDraftContent;

/**
 * Replaces a DRAFT's content and AI meta after a (re)draft. DRAFT only: a published report is never
 * overwritten by a redraft. No stale check: the redraft is the newer write by design.
 */
export async function setDraftAi(
  agencyId: string,
  id: string,
  content: ReportContentV1,
  meta: { aiDraftedAt: Date | null; aiError: string | null; userId: string | null },
  period?: { start: string; end: string },
): Promise<MonthlyReportRow> {
  await ownReport(agencyId, id);
  const res = await tenantDb(agencyId).clientMonthlyReport.updateMany({
    where: { id, status: "DRAFT" },
    data: { content: parseContent(content) as object, aiDraftedAt: meta.aiDraftedAt, aiError: meta.aiError, updatedById: meta.userId, ...(period ? { periodStart: toDate(period.start), periodEnd: toDate(period.end) } : {}) },
  });
  if (res.count !== 1) throw new Error("Unpublish first");
  return toRow(await ownReport(agencyId, id));
}

export async function publish(agencyId: string, id: string, userId: string | null): Promise<MonthlyReportRow> {
  const row = await ownReport(agencyId, id);
  // Only DRAFT -> PUBLISHED; publishing a published report is a no-op that keeps publishedAt.
  if (row.status === "DRAFT") {
    await tenantDb(agencyId).clientMonthlyReport.updateMany({
      where: { id, status: "DRAFT" },
      data: { status: "PUBLISHED", publishedAt: new Date(), publishedById: userId, updatedById: userId },
    });
  }
  return toRow(await ownReport(agencyId, id));
}

export async function unpublish(agencyId: string, id: string): Promise<MonthlyReportRow> {
  await ownReport(agencyId, id);
  // Atomic: a concurrent markSent can't slip in between a check and the update.
  const res = await tenantDb(agencyId).clientMonthlyReport.updateMany({
    where: { id, sentAt: null, status: "PUBLISHED" },
    data: { status: "DRAFT", publishedAt: null, publishedById: null },
  });
  if (res.count === 0) throw new Error("This report can't be unpublished: it is not published or was already emailed to the client");
  return toRow(await ownReport(agencyId, id));
}

async function ownPublished(agencyId: string, id: string) {
  const r = await ownReport(agencyId, id);
  if (r.status !== "PUBLISHED") throw new Error("Publish the report first");
  return r;
}

/**
 * Claims a PUBLISHED, unsent report for sending: one atomic update, so two staff or two tabs can't
 * both email the client. False when someone else already holds it (or it isn't published).
 */
export async function claimSend(agencyId: string, id: string, now: Date = new Date()): Promise<boolean> {
  await ownReport(agencyId, id);
  const res = await tenantDb(agencyId).clientMonthlyReport.updateMany({
    where: { id, status: "PUBLISHED", sentAt: null },
    data: { sentAt: now, sendError: null },
  });
  return res.count === 1;
}

/** A refused send: gives the claim back and records why. */
export async function releaseSend(agencyId: string, id: string, reason: string): Promise<void> {
  await ownReport(agencyId, id);
  await tenantDb(agencyId).clientMonthlyReport.updateMany({
    where: { id, status: "PUBLISHED" },
    data: { sentAt: null, sendError: reason.slice(0, 500) },
  });
}

/** Records who got the email. Keeps the `sentAt` of a claimed row (sets it when called without a claim). */
export async function markSent(agencyId: string, id: string, to: string[]): Promise<void> {
  const row = await ownPublished(agencyId, id);
  await tenantDb(agencyId).clientMonthlyReport.updateMany({
    where: { id, status: "PUBLISHED" },
    data: { sentAt: row.sentAt ?? new Date(), sentTo: to, sendError: null },
  });
}

export async function markSendError(agencyId: string, id: string, reason: string): Promise<void> {
  await ownPublished(agencyId, id);
  await tenantDb(agencyId).clientMonthlyReport.updateMany({ where: { id, status: "PUBLISHED" }, data: { sendError: reason.slice(0, 500) } });
}

export async function latestPublished(agencyId: string, clientAccountId: string): Promise<{ month: string } | null> {
  const r = await tenantDb(agencyId).clientMonthlyReport.findFirst({
    where: { clientAccountId, status: "PUBLISHED" },
    orderBy: { month: "desc" },
    select: { month: true },
  });
  return r ? { month: r.month } : null;
}

export async function getPublishedContent(
  agencyId: string,
  clientAccountId: string,
  month: string,
): Promise<{ content: ReportContentV1; publishedAt: Date; periodStart: string; periodEnd: string } | null> {
  validateMonth(month);
  const r = await tenantDb(agencyId).clientMonthlyReport.findFirst({ where: { clientAccountId, month, status: "PUBLISHED" } });
  if (!r || !r.publishedAt) return null;
  return { content: parseContent(r.content), publishedAt: r.publishedAt, periodStart: day(r.periodStart), periodEnd: day(r.periodEnd) };
}

/** Which of `clientAccountIds` have a DRAFT (not yet published) report for `month`: the "Report ready" pill. */
export async function readyDraftClientIds(agencyId: string, clientAccountIds: string[], month: string): Promise<Set<string>> {
  validateMonth(month);
  if (clientAccountIds.length === 0) return new Set();
  const rows = await tenantDb(agencyId).clientMonthlyReport.findMany({
    where: { clientAccountId: { in: clientAccountIds }, month, status: "DRAFT" },
    select: { clientAccountId: true },
  });
  return new Set(rows.map((r: { clientAccountId: string }) => r.clientAccountId));
}
