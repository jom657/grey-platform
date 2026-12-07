import prisma from "@/lib/prisma";
import { MAP_GRID_FEATURE } from "@/lib/agencies/constants";
import { agencyHasFeature } from "@/lib/agencies/features";

/** Whether the agency has Map rank grids on (no house exemption). For portal code, which can't import prisma. */
export async function agencyHasMapGrids(agencyId: string): Promise<boolean> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  return !!agency && agencyHasFeature(agency, MAP_GRID_FEATURE);
}
