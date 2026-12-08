"use server";

// Team actions for a client's Map rank grids on the agency client page (/admin/agencies/[agencyId]/clients/[clientId]).
// Reads: requireAdminOrManager. Writes: active ADMIN or MANAGER only (teamMayConnectReportingLogin, like the
// page's other writes). The client must belong to the agency in the URL; another agency's client id and a
// missing one both give "Client not found". The writes are shared with the project tab and the portal
// (src/lib/map-grids/manage.ts).
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { locateBusiness, type LocatedBusiness } from "@/lib/dataforseo/maps";
import { takeLocateSlot } from "@/lib/map-grids/locate-limit";
import { listClientMapGrids } from "@/lib/map-grids/read";
import { executeMapGridRun, startMapGridRun } from "@/lib/map-grids/runner";
import {
  deleteMapGrid,
  locateInputSchema,
  mapGridInputSchema,
  saveMapGrid,
  setMapGridActive,
  type ManageResult,
  type MapGridInput,
  type SimpleResult,
} from "@/lib/map-grids/manage";
import type { MapGridView } from "@/lib/map-grids/types";

const FEATURE_OFF = "Map rank grids aren't turned on for this agency";
const NOT_CONFIGURED = "Map grid scans aren't set up on this server";
const CLIENT_NOT_FOUND = "Client not found";
const READ_ONLY = "Only admins and managers can change this";

type Gate = { ok: true; userId: string } | { ok: false; error: string };

async function ownsClient(agencyId: string, clientId: string): Promise<boolean> {
  if (typeof agencyId !== "string" || !agencyId || typeof clientId !== "string" || !clientId) return false;
  return !!(await prisma.clientAccount.findFirst({ where: { id: clientId, agencyId }, select: { id: true } }));
}

async function writeGate(agencyId: string, clientId: string): Promise<Gate> {
  const { userId } = await requireAdminOrManager();
  if (!(await teamMayConnectReportingLogin(userId))) return { ok: false, error: READ_ONLY };
  if (!(await ownsClient(agencyId, clientId))) return { ok: false, error: CLIENT_NOT_FOUND };
  if (!(await agencyHasMapGrids(agencyId))) return { ok: false, error: FEATURE_OFF };
  return { ok: true, userId };
}

function revalidate(agencyId: string, clientId: string) {
  try {
    revalidatePath(`/admin/agencies/${agencyId}/clients/${clientId}`);
  } catch {
    // Outside a request scope.
  }
}

/** The client's grids for the team (competitors and raw scan errors), null for another agency's client, [] when the feature is off. */
export async function getAgencyClientMapGrids(agencyId: string, clientId: string): Promise<MapGridView[] | null> {
  await requireAdminOrManager();
  if (!(await ownsClient(agencyId, clientId))) return null;
  if (!(await agencyHasMapGrids(agencyId))) return [];
  return listClientMapGrids(clientId, { includeCompetitors: true, rawErrors: true });
}

export async function locateAgencyClientMapGridBusiness(
  agencyId: string,
  clientId: string,
  input: { placeId?: string; query?: string },
): Promise<{ ok: true; business: LocatedBusiness } | { ok: false; error: string }> {
  const gate = await writeGate(agencyId, clientId);
  if (!gate.ok) return gate;
  const parsed = locateInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid search" };
  if (!isDataForSeoConfigured()) return { ok: false, error: NOT_CONFIGURED };
  const limited = takeLocateSlot(clientId);
  if (limited) return { ok: false, error: limited };
  try {
    const business = await locateBusiness({ placeId: parsed.data.placeId, query: parsed.data.query });
    return business ? { ok: true, business } : { ok: false, error: "No business found" };
  } catch {
    return { ok: false, error: "Couldn't look up that business. Try again." };
  }
}

export async function saveAgencyClientMapGrid(
  agencyId: string,
  clientId: string,
  input: MapGridInput,
  gridId?: string,
): Promise<ManageResult> {
  const gate = await writeGate(agencyId, clientId);
  if (!gate.ok) return gate;
  const parsed = mapGridInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid grid" };
  const result = await saveMapGrid(prisma, clientId, parsed.data, gate.userId, gridId);
  if (result.ok) revalidate(agencyId, clientId);
  return result;
}

export async function setAgencyClientMapGridActive(
  agencyId: string,
  clientId: string,
  gridId: string,
  active: boolean,
): Promise<SimpleResult> {
  const gate = await writeGate(agencyId, clientId);
  if (!gate.ok) return gate;
  const result = await setMapGridActive(prisma, clientId, gridId, active);
  if (result.ok) revalidate(agencyId, clientId);
  return result;
}

export async function deleteAgencyClientMapGrid(agencyId: string, clientId: string, gridId: string): Promise<SimpleResult> {
  const gate = await writeGate(agencyId, clientId);
  if (!gate.ok) return gate;
  const result = await deleteMapGrid(prisma, clientId, gridId);
  if (result.ok) revalidate(agencyId, clientId);
  return result;
}

export async function runAgencyClientMapGridNow(agencyId: string, clientId: string, gridId: string): Promise<SimpleResult> {
  const gate = await writeGate(agencyId, clientId);
  if (!gate.ok) return gate;
  const owned = await prisma.mapGrid.findFirst({ where: { id: gridId, clientAccountId: clientId }, select: { id: true } });
  if (!owned) return { ok: false, error: "Grid not found" };
  const started = await startMapGridRun(gridId, gate.userId);
  if (!started.ok) return started;
  after(() => executeMapGridRun(started.runId));
  revalidate(agencyId, clientId);
  return { ok: true };
}
