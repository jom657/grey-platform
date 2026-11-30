import prisma from "@/lib/prisma";
import { brandForAgency } from "@/lib/platform/brand";

/** The brand an agency's own staff see in the portal (agency brand, else the neutral platform brand). */
export async function getAgencyBrand(agencyId: string): Promise<{ name: string; logoUrl: string | null }> {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { brandName: true, logoUrl: true },
  });
  return brandForAgency(agency);
}
