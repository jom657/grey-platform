"use server";

// Agency workspace actions. startReportingLogin begins connecting an extra
// Google reporting login: the agency's own staff (portal, never a preview) or
// the team's admins and managers. The callback re-checks who is signed in.
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { computeRows, loadAddClientsData, type AddClientsData } from "@/lib/agency-workspace/load-add-clients";
import { createAndLinkClients, type CreateAndLinkResult, type Selection } from "@/lib/agency-workspace/create-and-link";
import type { ServiceKey } from "@/lib/agency-workspace/board";
import { normalizeExternalId } from "@/lib/platform/data-source-ids";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { buildReportingLoginAuthUrl, signReportingLoginState } from "@/lib/agencies/google-oauth";
import { PREVIEW_READ_ONLY, requirePortalWrite } from "@/lib/portal/write-guard";
import prisma from "@/lib/prisma";
import { getReportLinkOwner, issueReportLink, revokeReportLinkById } from "@/lib/reports/links";
import { addReportNote as addNote, deleteReportNoteFor } from "@/lib/reports/notes";
import { addWorkItem as addWork, deleteWorkItemFor, setHidden, setPlan } from "@/lib/reports/work-items";
import { normalizeGoalFields, setGoals } from "@/lib/reports/goals";
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import type { WorkKind } from "@prisma/client";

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

// The plaintext link is returned here only; it is never stored, logged or revalidated into a page.
export async function createReportLink(
  clientAccountId: string,
  expiresInDays?: number | null,
  scope: Scope = "portal",
): Promise<{ id: string; url: string }> {
  const portal = isTeam(scope) ? null : await requirePortalWrite();
  const client = await prisma.clientAccount.findUnique({ where: { id: String(clientAccountId) }, select: { id: true, agencyId: true } });
  if (!client) {
    return missingTarget(portal);
  }
  const caller = await authorizeAddClients(client.agencyId, portal);
  let expiresAt: Date | null = null;
  if (expiresInDays !== undefined && expiresInDays !== null) {
    if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) throw new Error("Expiry must be 1 to 365 days");
    expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);
  }
  const link = await issueReportLink(client.id, client.agencyId, caller.userId, expiresAt);
  revalidateClientPages(client.agencyId, client.id);
  return link;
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
    case "TASK":
      row = await db.task.findFirst({ where: { id: refId, subproject: { isAgencyBoard: true }, project: { clientAccountId } }, select });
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
  // Hiding a task needs the agency's tasks feature, like every other task path.
  if (kind === "TASK" && !(await agencyHasTasks(client.agencyId))) throw new Error("Forbidden");
  if (!(await ownsWorkRef(client.agencyId, client.id, kind, String(refId)))) throw new Error("Forbidden");
  await setHidden(client.agencyId, client.id, kind, String(refId), !!hidden, caller.userId);
  revalidateClientPages(client.agencyId, client.id);
}
