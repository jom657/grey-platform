// Monthly update notes shown on a client's report. Always through tenantDb(agencyId), so an
// agency can neither read nor write another agency's client notes.
import { tenantDb } from "@/lib/tenant/db";

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const NOTE_MAX = 5000;

export function validateMonth(month: string): string {
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new Error("Month must look like 2026-11");
  return month;
}

export function cleanNoteBody(body: string): string {
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length < 1 || text.length > NOTE_MAX) throw new Error(`Write between 1 and ${NOTE_MAX} characters`);
  return text;
}

export async function listReportNotes(
  agencyId: string,
  clientAccountId: string,
  month: string,
): Promise<{ id: string; body: string; createdAt: Date }[]> {
  validateMonth(month);
  return tenantDb(agencyId).clientReportNote.findMany({
    where: { clientAccountId, month },
    orderBy: { createdAt: "desc" },
    select: { id: true, body: true, createdAt: true },
  });
}

export async function listAllReportNotes(
  agencyId: string,
  clientAccountId: string,
): Promise<{ id: string; month: string; body: string; createdAt: Date }[]> {
  return tenantDb(agencyId).clientReportNote.findMany({
    where: { clientAccountId },
    orderBy: [{ month: "desc" }, { createdAt: "desc" }],
    select: { id: true, month: true, body: true, createdAt: true },
  });
}

export async function addReportNote(agencyId: string, clientAccountId: string, month: string, body: string, authorId: string): Promise<{ id: string }> {
  validateMonth(month);
  const text = cleanNoteBody(body);
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!client) throw new Error("Forbidden");
  return db.clientReportNote.create({ data: { clientAccountId, month, body: text, authorId }, select: { id: true } });
}

// Returns false when the note isn't this agency's (or doesn't exist).
export async function deleteReportNoteFor(agencyId: string, noteId: string): Promise<boolean> {
  const db = tenantDb(agencyId);
  const note = await db.clientReportNote.findFirst({ where: { id: noteId }, select: { id: true } });
  if (!note) return false;
  await db.clientReportNote.deleteMany({ where: { id: noteId } });
  return true;
}
