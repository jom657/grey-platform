"use server";

// Agency portal actions for Map rank grids. Reads use portalAuth() (a team MEMBER may read);
// every write calls requirePortalWrite() first. The client must belong to the session's agency,
// checked through tenantDb(agencyId) before anything else; a missing id and another agency's id
// both give "Client not found". The writes are the team's (src/lib/map-grids/manage.ts).
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { portalAuth } from "@/lib/auth";
import { portalMayRunNow } from "@/lib/agencies/features";
import { RUN_NOW_REFUSED } from "@/lib/agencies/constants";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { getPortalMapGrids } from "@/lib/portal/map-grids";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { locateBusiness, type LocatedBusiness } from "@/lib/dataforseo/maps";
import { takeLocateSlot } from "@/lib/map-grids/locate-limit";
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

type Gate = { ok: true; agencyId: string; userId: string } | { ok: false; error: string };

/** `guard` is the result of requirePortalWrite(), called first in every exported write. */
async function ownedClientGate(guard: Awaited<ReturnType<typeof requirePortalWrite>>, clientId: string): Promise<Gate> {
  const gate = guard;
  if (!gate.ok) return gate;
  const { agencyId, userId } = gate.me;
  if (typeof clientId !== "string" || !clientId) return { ok: false, error: CLIENT_NOT_FOUND };
  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientId }, select: { id: true } });
  if (!client) return { ok: false, error: CLIENT_NOT_FOUND };
  if (!(await agencyHasMapGrids(agencyId))) return { ok: false, error: FEATURE_OFF };
  return { ok: true, agencyId, userId };
}

function revalidate(clientId: string) {
  try {
    revalidatePath(`/portal/clients/${clientId}`);
  } catch {
    // Outside a request scope.
  }
}

/** The client's grids, null when the client isn't the agency's, [] when the feature is off. */
export async function getPortalClientMapGrids(clientId: string): Promise<MapGridView[] | null> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  return getPortalMapGrids(me.agencyId, clientId, { rawErrors: me.viewer === "team" });
}

export async function locatePortalMapGridBusiness(
  clientId: string,
  input: { placeId?: string; query?: string },
): Promise<{ ok: true; business: LocatedBusiness } | { ok: false; error: string }> {
  const gate = await ownedClientGate(await requirePortalWrite(), clientId);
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

export async function savePortalMapGrid(clientId: string, input: MapGridInput, gridId?: string): Promise<ManageResult> {
  const gate = await ownedClientGate(await requirePortalWrite(), clientId);
  if (!gate.ok) return gate;
  const parsed = mapGridInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid grid" };
  const result = await saveMapGrid(tenantDb(gate.agencyId), clientId, parsed.data, gate.userId, gridId);
  if (result.ok) revalidate(clientId);
  return result;
}

export async function setPortalMapGridActive(clientId: string, gridId: string, active: boolean): Promise<SimpleResult> {
  const gate = await ownedClientGate(await requirePortalWrite(), clientId);
  if (!gate.ok) return gate;
  const result = await setMapGridActive(tenantDb(gate.agencyId), clientId, gridId, active);
  if (result.ok) revalidate(clientId);
  return result;
}

export async function deletePortalMapGrid(clientId: string, gridId: string): Promise<SimpleResult> {
  const gate = await ownedClientGate(await requirePortalWrite(), clientId);
  if (!gate.ok) return gate;
  const result = await deleteMapGrid(tenantDb(gate.agencyId), clientId, gridId);
  if (result.ok) revalidate(clientId);
  return result;
}

export async function runPortalMapGridNow(clientId: string, gridId: string): Promise<SimpleResult> {
  const write = await requirePortalWrite();
  const gate = await ownedClientGate(write, clientId);
  if (!gate.ok) return gate;
  // Ownership and the feature are checked above; now the team's Run now switch (a team viewer always may).
  if (!write.ok || !(await portalMayRunNow(write.me, "map-grids"))) return { ok: false, error: RUN_NOW_REFUSED };
  const owned = await tenantDb(gate.agencyId).mapGrid.findFirst({
    where: { id: gridId, clientAccountId: clientId },
    select: { id: true },
  });
  if (!owned) return { ok: false, error: "Grid not found" };
  const started = await startMapGridRun(gridId, gate.userId);
  if (!started.ok) return started;
  after(() => executeMapGridRun(started.runId));
  revalidate(clientId);
  return { ok: true };
}
