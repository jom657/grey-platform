import prisma from "@/lib/prisma";
import { AI_VISIBILITY_FEATURE } from "@/lib/agencies/constants";
import { agencyHasFeature } from "@/lib/agencies/features";

/** Whether the agency has AI visibility on (no house exemption). For portal code, which can't import prisma. */
export async function agencyHasAiVisibility(agencyId: string): Promise<boolean> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  return !!agency && agencyHasFeature(agency, AI_VISIBILITY_FEATURE);
}
