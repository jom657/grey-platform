import prisma from "@/lib/prisma";
import { clientExternalIds } from "@/lib/platform/data-source-ids";

/**
 * Whether a project page shows its LSA tab: the project's client has at least
 * one active LSA id (ClientDataSourceId GOOGLE_ADS, the same lookup the LSA inbox
 * uses), for every agency's clients, Magnet's included. The magnet DB isn't read.
 * The tab stays hidden for white-label projects (white-label rules). Never
 * throws: a failed lookup just hides the tab.
 */
export async function projectShowsLsaTab(project: { clientAccountId: string | null; agencyId: string }): Promise<boolean> {
  if (!project.clientAccountId) return false;
  try {
    const agency = await prisma.agency.findUnique({ where: { id: project.agencyId }, select: { kind: true } });
    if (!agency || agency.kind === "WHITE_LABEL") return false;
    return (await clientExternalIds(project.clientAccountId, "GOOGLE_ADS")).length > 0;
  } catch (err) {
    console.error("[lsa] project tab check failed:", err instanceof Error ? err.message : "error");
    return false;
  }
}
