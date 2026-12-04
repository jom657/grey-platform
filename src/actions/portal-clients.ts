"use server";

// Agency portal client actions: the agency adds and edits its own clients and picks their data
// sources. The agency always comes from the portal session, never from an argument or a body.
// Reads use portalAuth() (a previewing admin may read); every write calls requirePortalWrite()
// first (a preview is read-only). Ownership is checked through tenantDb(agencyId) before anything
// else, so another agency's id and a missing one both give "Forbidden". After that the writes go
// through the team's own helpers (createClientRecord, applyClientAccountPatch), so there is one write path.
import { revalidatePath } from "next/cache";
import type { ClientAccountWithProject } from "@/actions/clients";
import { portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { createClientRecord } from "@/lib/clients/create";
import { applyClientAccountPatch } from "@/lib/clients/update";
import { portalClientCreateSchema, portalClientPatchSchema } from "@/lib/clients/portal-schema";

const FORBIDDEN = "Forbidden";
const SIGN_IN = "Please sign in again.";

async function readerAgencyId(): Promise<string> {
  const me = await portalAuth();
  if (!me) throw new Error(SIGN_IN);
  return me.agencyId;
}

async function writerAgencyId(): Promise<string> {
  const gate = await requirePortalWrite();
  if (!gate.ok) throw new Error(gate.error);
  return gate.me.agencyId;
}

async function ownsClient(agencyId: string, clientAccountId: string): Promise<boolean> {
  if (typeof clientAccountId !== "string" || !clientAccountId) return false;
  const row = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  return !!row;
}

// The team's list shape with the team-only parts empty: no project, services or billing.
async function shapeOf(agencyId: string, ids: string[] | { id: string }): Promise<ClientAccountWithProject[]> {
  const where = Array.isArray(ids) ? { id: { in: ids } } : { id: ids.id };
  const rows = await tenantDb(agencyId).clientAccount.findMany({ where, orderBy: { businessName: "asc" } });
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true, kind: true } });
  return rows.map((row) => ({
    ...row,
    agency: agency ?? { id: agencyId, name: "", kind: "WHITE_LABEL" as const },
    linkedProject: null,
    servicePlans: [],
    billing: null,
    liveBilling: null,
    billingStatusCoarse: null,
  })) as ClientAccountWithProject[];
}

function revalidate() {
  try {
    revalidatePath("/portal");
  } catch {
    // Outside a request scope.
  }
}

/** The agency's own clients, A to Z. */
export async function listPortalClientAccounts(): Promise<ClientAccountWithProject[]> {
  const agencyId = await readerAgencyId();
  const rows = await tenantDb(agencyId).clientAccount.findMany({ select: { id: true } });
  return shapeOf(agencyId, rows.map((r) => r.id));
}

export async function createPortalClient(input: unknown): Promise<ClientAccountWithProject> {
  const agencyId = await writerAgencyId();
  const parsed = portalClientCreateSchema.parse(input);
  // The agency is the session's, whatever the body said (the schema has no agencyId to carry).
  const created = await createClientRecord({ ...parsed, agencyId }, { syncMagnet: false });
  revalidate();
  const [row] = await shapeOf(agencyId, { id: created.id });
  return row;
}

export async function updatePortalClient(id: string, patch: unknown): Promise<ClientAccountWithProject> {
  const agencyId = await writerAgencyId();
  if (!(await ownsClient(agencyId, id))) throw new Error(FORBIDDEN);
  const parsed = portalClientPatchSchema.parse(patch);
  await applyClientAccountPatch(id, parsed, { syncMagnet: false });
  revalidate();
  const [row] = await shapeOf(agencyId, { id });
  return row;
}

