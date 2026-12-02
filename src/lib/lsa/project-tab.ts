import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { clientExternalIds } from "@/lib/platform/data-source-ids";

/**
 * Whether a project page (a team page) shows its LSA tab: the project's client
 * has at least one active LSA id (ClientDataSourceId GOOGLE_ADS, the same lookup
 * the LSA inbox uses) and its agency has `tool:lsa`, for every agency (white-label
 * and Magnet alike). The magnet DB isn't read. Never throws: a failed lookup just
 * hides the tab.
 */
export async function projectShowsLsaTab(project: { clientAccountId: string | null; agencyId: string }): Promise<boolean> {
  if (!project.clientAccountId) return false;
  try {
    const agency = await prisma.agency.findUnique({
      where: { id: project.agencyId },
      select: { kind: true, features: true },
    });
    if (!agency || !agencyHasFeature(agency, "tool:lsa")) return false;
    return (await clientExternalIds(project.clientAccountId, "GOOGLE_ADS")).length > 0;
  } catch (err) {
    console.error("[lsa] project tab check failed:", err instanceof Error ? err.message : "error");
    return false;
  }
}
