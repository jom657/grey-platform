// The agency tasks feature switch. The only agency-tasks file (besides people.ts) that reads
// @/lib/prisma: it reads Agency itself, which tenantDb refuses.
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";

export async function agencyHasTasks(agencyId: string): Promise<boolean> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  return !!agency && agencyHasFeature(agency, "tool:tasks");
}
