// Work the agency adds by hand to a client's "This month" page, the "Coming up" plan, and
// automatic items the agency hides. Always through tenantDb(agencyId), so an agency can neither
// read nor write another agency's client data.
import { tenantDb } from "@/lib/tenant/db";
import { validateMonth } from "./notes";
import type { WorkKind } from "@prisma/client";

export const TITLE_MAX = 200;
export const PLAN_MAX = 2000;
export const URL_MAX = 2000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeWorkUrl(raw: string | null | undefined): string | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return null;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error("Links must start with http:// or https://");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Links must start with http:// or https://");
  if (text.length > URL_MAX) throw new Error("Links can be at most 2,000 characters");
  return text;
}

/** The months the agency can add work to: this month and last month (UTC), current first. */
export function workMonths(now: Date = new Date()): [string, string] {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const fmt = (d: Date) => d.toISOString().slice(0, 7);
  return [fmt(new Date(Date.UTC(y, m, 1))), fmt(new Date(Date.UTC(y, m - 1, 1)))];
}

/** The days work can be dated in `month` (one of workMonths): its 1st through its last day, never after today. */
export function workDateRange(month: string, now: Date = new Date()): { min: string; max: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  return { min: `${month}-01`, max: last < today ? last : today };
}

function parseDoneOn(value: string, now: Date): Date {
  if (typeof value !== "string" || !DAY_RE.test(value)) throw new Error("Date must look like 2026-12-01");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error("Not a real date");
  if (value > now.toISOString().slice(0, 10)) throw new Error("The date can't be in the future");
  if (!workMonths(now).includes(value.slice(0, 7))) throw new Error("Pick a date in this month or last month");
  return date;
}

const isUniqueClash = (e: unknown) => (e as { code?: string } | null)?.code === "P2002";

function cleanTitle(title: string): string {
  const text = typeof title === "string" ? title.trim() : "";
  if (text.length < 1 || text.length > TITLE_MAX) throw new Error(`Write between 1 and ${TITLE_MAX} characters`);
  return text;
}

async function assertOwnClient(agencyId: string, clientAccountId: string) {
  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!client) throw new Error("Forbidden");
}

export async function listWorkItems(
  agencyId: string,
  clientAccountId: string,
  month: string,
): Promise<{ id: string; doneOn: string; title: string; url: string | null }[]> {
  validateMonth(month);
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  const rows = await tenantDb(agencyId).clientWorkItem.findMany({
    where: { clientAccountId, doneOn: { gte: start, lt: end } },
    orderBy: [{ doneOn: "desc" }, { createdAt: "desc" }],
    select: { id: true, doneOn: true, title: true, url: true },
  });
  return rows.map((r) => ({ id: r.id, doneOn: r.doneOn.toISOString().slice(0, 10), title: r.title, url: r.url }));
}

export async function addWorkItem(
  agencyId: string,
  clientAccountId: string,
  input: { doneOn: string; title: string; url?: string | null },
  authorId: string,
  now: Date = new Date(),
): Promise<{ id: string }> {
  const doneOn = parseDoneOn(input.doneOn, now);
  const title = cleanTitle(input.title);
  const url = normalizeWorkUrl(input.url);
  await assertOwnClient(agencyId, clientAccountId);
  return tenantDb(agencyId).clientWorkItem.create({ data: { clientAccountId, doneOn, title, url, authorId }, select: { id: true } });
}

// Returns false when the item isn't this agency's (or doesn't exist).
export async function deleteWorkItemFor(agencyId: string, id: string): Promise<boolean> {
  const db = tenantDb(agencyId);
  const item = await db.clientWorkItem.findFirst({ where: { id }, select: { id: true } });
  if (!item) return false;
  await db.clientWorkItem.deleteMany({ where: { id } });
  return true;
}

export async function getPlan(agencyId: string, clientAccountId: string): Promise<{ body: string; updatedAt: string } | null> {
  const row = await tenantDb(agencyId).clientPlan.findFirst({ where: { clientAccountId }, select: { body: true, updatedAt: true } });
  return row ? { body: row.body, updatedAt: row.updatedAt.toISOString() } : null;
}

export async function setPlan(agencyId: string, clientAccountId: string, body: string, userId: string): Promise<void> {
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length > PLAN_MAX) throw new Error(`Write at most ${PLAN_MAX} characters`);
  await assertOwnClient(agencyId, clientAccountId);
  const db = tenantDb(agencyId);
  if (!text) {
    await db.clientPlan.deleteMany({ where: { clientAccountId } });
    return;
  }
  const existing = await db.clientPlan.findFirst({ where: { clientAccountId }, select: { id: true } });
  const update = () => db.clientPlan.updateMany({ where: { clientAccountId }, data: { body: text, updatedById: userId } });
  if (existing) {
    await update();
    return;
  }
  try {
    await db.clientPlan.create({ data: { clientAccountId, body: text, updatedById: userId } });
  } catch (e) {
    // A second save created the row first (double click): keep this text on it.
    if (!isUniqueClash(e)) throw e;
    await update();
  }
}

export async function listHidden(agencyId: string, clientAccountId: string): Promise<Set<string>> {
  const rows = await tenantDb(agencyId).clientWorkHidden.findMany({ where: { clientAccountId }, select: { kind: true, refId: true } });
  return new Set(rows.map((r) => `${r.kind}:${r.refId}`));
}

export async function setHidden(
  agencyId: string,
  clientAccountId: string,
  kind: WorkKind,
  refId: string,
  hidden: boolean,
  userId: string,
): Promise<void> {
  await assertOwnClient(agencyId, clientAccountId);
  const db = tenantDb(agencyId);
  if (!hidden) {
    await db.clientWorkHidden.deleteMany({ where: { clientAccountId, kind, refId } });
    return;
  }
  const existing = await db.clientWorkHidden.findFirst({ where: { clientAccountId, kind, refId }, select: { id: true } });
  if (existing) return;
  try {
    await db.clientWorkHidden.create({ data: { clientAccountId, kind, refId, hiddenById: userId } });
  } catch (e) {
    if (!isUniqueClash(e)) throw e; // hidden by a second click a moment earlier: already done
  }
}
