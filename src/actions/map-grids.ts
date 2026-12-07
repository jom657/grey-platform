"use server";

// Team actions for a project's Map rank grids. Access is the project Analytics tab's
// (requireProjectAnalyticsAccess); CLIENT users can read grids (never competitors) and write nothing. Writes
// share src/lib/map-grids/manage.ts with the portal actions.
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";
import prisma from "@/lib/prisma";
import { MAP_GRID_FEATURE } from "@/lib/agencies/constants";
import { clientHasFeature } from "@/lib/agencies/features";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { locateBusiness, type LocatedBusiness } from "@/lib/dataforseo/maps";
import { takeLocateSlot } from "@/lib/map-grids/locate-limit";
import { getClientGbpLocations } from "@/lib/gbp/linkage";
import { listClientMapGrids } from "@/lib/map-grids/read";
import { forClientView } from "@/lib/map-grids/client-view";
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

type GbpPick = { name: string; title: string; address: string | null; placeId: string | null };
type Gate = { ok: true; userId: string; clientId: string } | { ok: false; error: string };

/** Writes: signed-in team user (not CLIENT) on a project that has a client with the feature on. */
async function writeGate(projectId: string): Promise<Gate> {
  let access;
  try {
    access = await requireProjectAnalyticsAccess(projectId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Unauthorized" };
  }
  if (access.isClient) return { ok: false, error: "Forbidden" };
  if (!access.clientAccountId) return { ok: false, error: "This project has no client" };
  if (!(await clientHasFeature(access.clientAccountId, MAP_GRID_FEATURE))) return { ok: false, error: FEATURE_OFF };
  return { ok: true, userId: access.userId, clientId: access.clientAccountId };
}

function revalidate(projectId: string) {
  revalidatePath(`/projects/${projectId}`);
}

export async function getProjectMapGrids(projectId: string): Promise<{
  enabled: boolean;
  canEdit: boolean;
  grids: MapGridView[];
  gbpLocations: GbpPick[];
}> {
  const access = await requireProjectAnalyticsAccess(projectId);
  const off = { enabled: false, canEdit: false, grids: [], gbpLocations: [] };
  if (!access.clientAccountId) return off;
  const clientId = access.clientAccountId;
  if (!(await clientHasFeature(clientId, MAP_GRID_FEATURE))) return off;

  // CLIENT users see what the client report shows: scans only (no competitors, errors, cost, ids or
  // schedule). Only the platform team sees the raw scan error.
  if (access.isClient) {
    const views = await listClientMapGrids(clientId, { includeCompetitors: false });
    return { enabled: true, canEdit: false, grids: views.map(forClientView), gbpLocations: [] };
  }
  const grids = await listClientMapGrids(clientId, { includeCompetitors: true, rawErrors: true });

  const links = await prisma.gbpLocationLink.findMany({
    where: { clientAccountId: clientId },
    select: { locationName: true, title: true, address: true },
    orderBy: { createdAt: "asc" },
  });
  const placeIds = new Map<string, string | null>();
  if (links.length) {
    try {
      for (const loc of await getClientGbpLocations(clientId)) placeIds.set(loc.name, loc.placeId ?? null);
    } catch {
      // The picker still works without place ids.
    }
  }
  return {
    enabled: true,
    canEdit: true,
    grids,
    gbpLocations: links.map((l) => ({
      name: l.locationName,
      title: l.title ?? l.locationName,
      address: l.address,
      placeId: placeIds.get(l.locationName) ?? null,
    })),
  };
}

export async function locateProjectMapGridBusiness(
  projectId: string,
  input: { placeId?: string; query?: string },
): Promise<{ ok: true; business: LocatedBusiness } | { ok: false; error: string }> {
  const gate = await writeGate(projectId);
  if (!gate.ok) return gate;
  const parsed = locateInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid search" };
  if (!isDataForSeoConfigured()) return { ok: false, error: NOT_CONFIGURED };
  const limited = takeLocateSlot(gate.clientId);
  if (limited) return { ok: false, error: limited };
  try {
    const business = await locateBusiness({ placeId: parsed.data.placeId, query: parsed.data.query });
    return business ? { ok: true, business } : { ok: false, error: "No business found" };
  } catch {
    return { ok: false, error: "Couldn't look up that business. Try again." };
  }
}

export async function saveProjectMapGrid(
  projectId: string,
  input: MapGridInput,
  gridId?: string,
): Promise<ManageResult> {
  const gate = await writeGate(projectId);
  if (!gate.ok) return gate;
  const parsed = mapGridInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid grid" };
  const result = await saveMapGrid(prisma, gate.clientId, parsed.data, gate.userId, gridId);
  if (result.ok) revalidate(projectId);
  return result;
}

export async function setProjectMapGridActive(projectId: string, gridId: string, active: boolean): Promise<SimpleResult> {
  const gate = await writeGate(projectId);
  if (!gate.ok) return gate;
  const result = await setMapGridActive(prisma, gate.clientId, gridId, active);
  if (result.ok) revalidate(projectId);
  return result;
}

export async function deleteProjectMapGrid(projectId: string, gridId: string): Promise<SimpleResult> {
  const gate = await writeGate(projectId);
  if (!gate.ok) return gate;
  const result = await deleteMapGrid(prisma, gate.clientId, gridId);
  if (result.ok) revalidate(projectId);
  return result;
}

export async function runProjectMapGridNow(projectId: string, gridId: string): Promise<SimpleResult> {
  const gate = await writeGate(projectId);
  if (!gate.ok) return gate;
  const owned = await prisma.mapGrid.findFirst({
    where: { id: gridId, clientAccountId: gate.clientId },
    select: { id: true },
  });
  if (!owned) return { ok: false, error: "Grid not found" };
  const started = await startMapGridRun(gridId, gate.userId);
  if (!started.ok) return started;
  after(() => executeMapGridRun(started.runId));
  revalidate(projectId);
  return { ok: true };
}
