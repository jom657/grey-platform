"use server";

// Agency workspace actions. startReportingLogin begins connecting an extra
// Google reporting login: the agency's own staff (portal, never a preview) or
// the team's admins and managers. The callback re-checks who is signed in.
import { revalidatePath } from "next/cache";
import { auth, portalAuth } from "@/lib/auth";
import { computeRows, loadAddClientsData, type AddClientsData } from "@/lib/agency-workspace/load-add-clients";
import { createAndLinkClients, type CreateAndLinkResult, type Selection } from "@/lib/agency-workspace/create-and-link";
import type { ServiceKey } from "@/lib/agency-workspace/board";
import { normalizeExternalId } from "@/lib/platform/data-source-ids";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { buildReportingLoginAuthUrl, signReportingLoginState } from "@/lib/agencies/google-oauth";
import { PREVIEW_READ_ONLY, requirePortalWrite } from "@/lib/portal/write-guard";
import prisma from "@/lib/prisma";
import { currentReportLink, expireOtherLinks, getReportLinkOwner, issueReportLink, revokeReportLinkById } from "@/lib/reports/links";
import { addReportNote as addNote, deleteReportNoteFor } from "@/lib/reports/notes";
import { addWorkItem as addWork, deleteWorkItemFor, setHidden, setPlan } from "@/lib/reports/work-items";
import { normalizeGoalFields, setGoals } from "@/lib/reports/goals";
import { tenantDb } from "@/lib/tenant/db";
import type { WorkKind } from "@prisma/client";
import { draftMonthlyReport } from "@/lib/reports/monthly/draft";
import { buildSnapshot } from "@/lib/reports/monthly/snapshot";
import { cleanEdits, refreshContent } from "@/lib/reports/monthly/content";
import { getMonthlyReport, publish, ReportConflictError, saveDraftContent, unpublish } from "@/lib/reports/monthly/store";

// Every action takes the host it is called from. "team" (the team console's agency pages) skips the
// portal session entirely, so an admin's portal-preview cookie can't refuse team writes; it then
// admits only an active team ADMIN or MANAGER. Anything else is "portal": requirePortalWrite, where a
// preview stays read-only. An agency user calling with "team" is refused (auth() is null for them).
type Scope = "portal" | "team";
const isTeam = (scope: unknown) => scope === "team";

export async function startReportingLogin(agencyId: string, scope: Scope = "portal"): Promise<{ url: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  let userId: string;
  let host: "portal" | "admin";
  if (portal?.ok) {
    if (portal.me.agencyId !== agencyId) throw new Error("Forbidden");
    userId = portal.me.userId;
    host = "portal";
  } else if (portal && portal.error === "Preview is read-only") {
    throw new Error("Preview is read-only");
  } else {
    // No portal session: only an active team ADMIN or MANAGER (not MEMBER), by the database role.
    const session = await auth();
    const id = session?.user?.id;
    if (!id || !(await teamMayConnectReportingLogin(id))) throw new Error("Forbidden");
    userId = id;
    host = "admin";
  }
  return { url: buildReportingLoginAuthUrl(signReportingLoginState({ agencyId, userId, host })) };
}

// ---- Add clients -------------------------------------------------------------------------
// Same auth as startReportingLogin: the agency's own staff (never a preview) or an active team
// ADMIN or MANAGER. The viewer decides what the grey login may show.
type Caller = { userId: string; viewer: "agency" | "team" };

// null: the team host (no portal session read at all).
type PortalWrite = Awaited<ReturnType<typeof requirePortalWrite>> | null;

async function authorizeAddClients(agencyId: string, portal: PortalWrite): Promise<Caller> {
  if (portal?.ok) {
    if (portal.me.agencyId !== agencyId) throw new Error("Forbidden");
    return { userId: portal.me.userId, viewer: "agency" };
  }
  if (portal && portal.error === PREVIEW_READ_ONLY) throw new Error(PREVIEW_READ_ONLY);
  const session = await auth();
  const id = session?.user?.id;
  if (!id || !(await teamMayConnectReportingLogin(id))) throw new Error("Forbidden");
  return { userId: id, viewer: "team" };
}

export async function loadAddClients(agencyId: string, scope: Scope = "portal"): Promise<AddClientsData> {
  const caller = await authorizeAddClients(agencyId, isTeam(scope) ? null : await requirePortalWrite());
  return loadAddClientsData(agencyId, caller.viewer);
}

export async function createAndLink(agencyId: string, selections: Selection[], scope: Scope = "portal"): Promise<CreateAndLinkResult> {
  const caller = await authorizeAddClients(agencyId, isTeam(scope) ? null : await requirePortalWrite());
  const { rows, logins } = await computeRows(agencyId, caller.viewer);

  // Re-validate every pick: visible to this viewer, not owned elsewhere, and (reporting) a CONNECTED login of this agency.
  const allowed = new Set<string>();
  for (const row of rows) {
    for (const service of Object.keys(row.properties) as ServiceKey[]) {
      if (row.blocked[service]) continue;
      for (const p of row.properties[service] ?? []) allowed.add(`${service}:${p.externalId}`);
    }
  }
  const connected = new Set(logins.filter((l) => l.status === "CONNECTED").map((l) => l.id));
  const rejected: CreateAndLinkResult["skipped"] = [];
  const clean: Selection[] = (Array.isArray(selections) ? selections : []).map((sel) => {
    const label = sel.newClient?.businessName?.trim() || "(selected client)";
    const picks = (Array.isArray(sel.picks) ? sel.picks : []).filter((p) => {
      const ok =
        allowed.has(`${p.service}:${normalizeExternalId(p.service, p.externalId)}`) &&
        (p.via?.kind !== "reporting" || connected.has(p.via.loginId));
      if (!ok) rejected.push({ businessName: label, reason: "Not available to this agency" });
      return ok;
    });
    return { clientAccountId: sel.clientAccountId ?? null, newClient: sel.newClient, picks };
  });

  const result = await createAndLinkClients(agencyId, caller.userId, clean);
  result.skipped.push(...rejected);
  for (const path of ["/portal", "/portal/add-clients", `/admin/agencies/${agencyId}`, `/admin/agencies/${agencyId}/add-clients`]) revalidatePath(path);
  return result;
}

// ---- Report links and notes ---------------------------------------------------------------
// Agency ids are never caller input: they come from the client (or link, or note) row, and the
// caller must belong to that agency (or be an active team ADMIN/MANAGER).
function revalidateClientPages(agencyId: string, clientId: string) {
  revalidatePath(`/portal/clients/${clientId}`);
  revalidatePath(`/admin/agencies/${agencyId}/clients/${clientId}`);
}

// A missing target looks like any other refusal; a preview still says it is read-only.
function missingTarget(portal: PortalWrite): never {
  if (portal && !portal.ok && portal.error === PREVIEW_READ_ONLY) throw new Error(PREVIEW_READ_ONLY);
  throw new Error("Forbidden");
}

// The standing link is kept encrypted, so the panel can show and copy it again. Reading it is allowed in a
// portal preview (copying only); making one needs write access.
export async function getReportLinkUrl(
  clientAccountId: string,
  scope: Scope = "portal",
): Promise<{ url: string; created: boolean } | { url: null; reason: "preview" }> {
  const id = String(clientAccountId);
  let portal: PortalWrite = null;
  if (!isTeam(scope)) {
    const me = await portalAuth();
    if (!me) throw new Error("Forbidden");
    const client = await prisma.clientAccount.findUnique({ where: { id }, select: { id: true, agencyId: true } });
    if (!client || client.agencyId !== me.agencyId) throw new Error("Forbidden");
    if (me.preview) {
      const current = await currentReportLink(client.agencyId, client.id);
      return current ? { url: current.url, created: false } : { url: null, reason: "preview" };
    }
    portal = await requirePortalWrite(); // the write gate, for a link that has to be made
  }
  const { client, caller } = await authorizeForClient(id, portal);
  const current = await currentReportLink(client.agencyId, client.id);
  if (current) return { url: current.url, created: false };
  const link = await issueReportLink(client.id, client.agencyId, caller.userId);
  await expireOtherLinks(client.agencyId, client.id, link.id);
  revalidateClientPages(client.agencyId, client.id);
  return { url: link.url, created: true };
}

// A new link: the old ones keep working for ROTATION_GRACE_DAYS, then stop.
export async function rotateReportLink(clientAccountId: string, scope: Scope = "portal"): Promise<{ url: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const link = await issueReportLink(client.id, client.agencyId, caller.userId);
  await expireOtherLinks(client.agencyId, client.id, link.id);
  revalidateClientPages(client.agencyId, client.id);
  return { url: link.url };
}

export async function revokeReportLink(linkId: string, scope: Scope = "portal"): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const link = await getReportLinkOwner(String(linkId));
  if (!link) {
    return missingTarget(portal);
  }
  await authorizeAddClients(link.agencyId, portal);
  await revokeReportLinkById(String(linkId));
  revalidateClientPages(link.agencyId, link.clientAccountId);
}

export async function addReportNote(clientAccountId: string, month: string, body: string, scope: Scope = "portal"): Promise<{ id: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const client = await prisma.clientAccount.findUnique({ where: { id: String(clientAccountId) }, select: { id: true, agencyId: true } });
  if (!client) {
    return missingTarget(portal);
  }
  const caller = await authorizeAddClients(client.agencyId, portal);
  const note = await addNote(client.agencyId, client.id, month, body, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
  return note;
}

export async function deleteReportNote(noteId: string, scope: Scope = "portal"): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  // The note's agency comes from its client row; tenantDb then scopes the delete to that agency.
  const note = await prisma.clientReportNote.findUnique({ where: { id: String(noteId) }, select: { id: true, clientAccountId: true, clientAccount: { select: { agencyId: true } } } });
  if (!note) {
    return missingTarget(portal);
  }
  const agencyId = note.clientAccount.agencyId;
  await authorizeAddClients(agencyId, portal);
  if (!(await deleteReportNoteFor(agencyId, note.id))) throw new Error("Forbidden");
  revalidateClientPages(agencyId, note.clientAccountId);
}

// ---- Client page: work added by hand, "Coming up" plan, hidden automatic items --------------------
async function authorizeForClient(clientAccountId: string, portal: PortalWrite) {
  const client = await prisma.clientAccount.findUnique({ where: { id: String(clientAccountId) }, select: { id: true, agencyId: true } });
  if (!client) return missingTarget(portal);
  const caller = await authorizeAddClients(client.agencyId, portal);
  return { client, caller };
}

export async function addWorkItem(
  clientAccountId: string,
  input: { doneOn: string; title: string; url?: string },
  scope: Scope = "portal",
): Promise<{ id: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const item = await addWork(client.agencyId, client.id, { doneOn: input?.doneOn, title: input?.title, url: input?.url }, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
  return item;
}

export async function deleteWorkItem(itemId: string, scope: Scope = "portal"): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const item = await prisma.clientWorkItem.findUnique({ where: { id: String(itemId) }, select: { id: true, clientAccountId: true, clientAccount: { select: { agencyId: true } } } });
  if (!item) return missingTarget(portal);
  const agencyId = item.clientAccount.agencyId;
  await authorizeAddClients(agencyId, portal);
  if (!(await deleteWorkItemFor(agencyId, item.id))) throw new Error("Forbidden");
  revalidateClientPages(agencyId, item.clientAccountId);
}

export async function saveClientPlan(clientAccountId: string, body: string, scope: Scope = "portal"): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  await setPlan(client.agencyId, client.id, body, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
}

export async function saveClientGoals(
  clientAccountId: string,
  fields: unknown,
  scope: Scope = "portal",
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const portal = isTeam(scope) ? null : await requirePortalWrite();
    const { client, caller } = await authorizeForClient(clientAccountId, portal);
    await setGoals(client.agencyId, client.id, normalizeGoalFields(fields), caller.userId);
    revalidateClientPages(client.agencyId, client.id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save" };
  }
}

// The ref must be a row of that kind belonging to this client (read through tenantDb).
async function ownsWorkRef(agencyId: string, clientAccountId: string, kind: WorkKind, refId: string): Promise<boolean> {
  const db = tenantDb(agencyId);
  const where = { id: refId, clientAccountId };
  const select = { id: true };
  let row: { id: string } | null = null;
  switch (kind) {
    case "BLOG_POST":
      row = await db.blogPost.findFirst({ where, select });
      break;
    case "SOCIAL_POST":
      row = await db.socialPost.findFirst({ where: { id: refId, blogPost: { clientAccountId } }, select });
      break;
    case "GBP_POST":
      row = await db.gbpPost.findFirst({ where, select });
      break;
    case "REVIEW_REPLY":
      row = await db.gbpReviewRecord.findFirst({ where, select });
      break;
    case "SEO_FIX":
      row = await db.seoFix.findFirst({ where, select });
      break;
    case "PHOTO":
      row = await db.photoCandidate.findFirst({ where, select });
      break;
  }
  return !!row;
}

export async function setWorkItemHidden(
  clientAccountId: string,
  kind: WorkKind,
  refId: string,
  hidden: boolean,
  scope: Scope = "portal",
): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  if (!(await ownsWorkRef(client.agencyId, client.id, kind, String(refId)))) throw new Error("Forbidden");
  await setHidden(client.agencyId, client.id, kind, String(refId), !!hidden, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
}

// ---- Monthly reports ---------------------------------------------------------------------------
// Every action authorizes the client first, then proves the report id is that client's (through tenantDb).
async function ownedReport(agencyId: string, clientAccountId: string, id: string) {
  const r = await tenantDb(agencyId).clientMonthlyReport.findFirst({ where: { id: String(id), clientAccountId }, select: { month: true } });
  if (!r) throw new Error("Forbidden");
  const row = await getMonthlyReport(agencyId, clientAccountId, r.month);
  if (!row) throw new Error("Forbidden");
  return row;
}

export async function draftReport(
  clientAccountId: string,
  month: string,
  period?: { start: string; end: string },
  scope: Scope = "portal",
): Promise<{ id: string; aiError: string | null }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const res = await draftMonthlyReport(client.agencyId, client.id, String(month), { period: period ? { start: String(period.start), end: String(period.end) } : undefined, userId: caller.userId });
  revalidateClientPages(client.agencyId, client.id);
  return res;
}

export async function saveReport(
  clientAccountId: string,
  id: string,
  edits: unknown,
  expectedUpdatedAt: string,
  scope: Scope = "portal",
): Promise<{ updatedAt: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const row = await ownedReport(client.agencyId, client.id, id);
  try {
    const saved = await saveDraftContent(client.agencyId, row.id, cleanEdits(edits, row.content), caller.userId, String(expectedUpdatedAt));
    revalidateClientPages(client.agencyId, client.id);
    return { updatedAt: saved.updatedAt };
  } catch (e) {
    if (e instanceof ReportConflictError) throw new Error("This report changed. Reload to see the latest.");
    throw e;
  }
}

export async function refreshReportNumbers(clientAccountId: string, id: string, scope: Scope = "portal"): Promise<{ updatedAt: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const row = await ownedReport(client.agencyId, client.id, id);
  if (row.status !== "DRAFT") throw new Error("Unpublish first");
  const snap = await buildSnapshot(client.agencyId, client.id, { start: row.periodStart, end: row.periodEnd });
  try {
    const saved = await saveDraftContent(client.agencyId, row.id, refreshContent(row.content, snap), caller.userId, row.updatedAt);
    revalidateClientPages(client.agencyId, client.id);
    return { updatedAt: saved.updatedAt };
  } catch (e) {
    if (e instanceof ReportConflictError) throw new Error("This report changed. Reload to see the latest.");
    throw e;
  }
}

export async function publishReport(clientAccountId: string, id: string, scope: Scope = "portal"): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const row = await ownedReport(client.agencyId, client.id, id);
  await publish(client.agencyId, row.id, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
}

export async function unpublishReport(clientAccountId: string, id: string, scope: Scope = "portal"): Promise<void> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client } = await authorizeForClient(clientAccountId, portal);
  const row = await ownedReport(client.agencyId, client.id, id);
  await unpublish(client.agencyId, row.id);
  revalidateClientPages(client.agencyId, client.id);
}

// Publishes (if needed) and emails the report with a fresh link. A refusal comes back as
// { ok: false, reason }, never thrown; the report stays published and the reason is stored.
export async function publishAndEmailReport(
  clientAccountId: string,
  id: string,
  scope: Scope = "portal",
): Promise<{ ok: true; to: string[] } | { ok: false; reason: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const row = await ownedReport(client.agencyId, client.id, id);
  await publish(client.agencyId, row.id, caller.userId);
  const { sendMonthlyReport } = await import("@/lib/reports/monthly/send"); // lazy: loads the email stack only when sending
  const res = await sendMonthlyReport(client.agencyId, client.id, row.id, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
  return res;
}

export async function emailReport(
  clientAccountId: string,
  id: string,
  scope: Scope = "portal",
): Promise<{ ok: true; to: string[] } | { ok: false; reason: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const { client, caller } = await authorizeForClient(clientAccountId, portal);
  const row = await ownedReport(client.agencyId, client.id, id);
  const { sendMonthlyReport } = await import("@/lib/reports/monthly/send"); // lazy: loads the email stack only when sending
  const res = await sendMonthlyReport(client.agencyId, client.id, row.id, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
  return res;
}
