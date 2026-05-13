import prisma from "@/lib/prisma";
import { findMagnetClientByBusinessName, getMagnetClient } from "./queries";
import type { MagnetClient } from "./types";

export type ResolvedMagnetLink =
  | { linked: true; magnetClient: MagnetClient }
  | { linked: false };

/**
 * Resolve the magnet `clients` row a project points to.
 *
 * Order of precedence:
 *  1. project.magnetClientId — explicit stored link.
 *  2. Case-insensitive name match against clients.business_name. On hit,
 *     persist the id back so subsequent reads short-circuit.
 *  3. Unlinked — caller renders the empty state.
 */
export async function resolveMagnetClient(project: {
  id: string;
  name: string;
  magnetClientId: number | null;
}): Promise<ResolvedMagnetLink> {
  if (project.magnetClientId != null) {
    const mc = await getMagnetClient(project.magnetClientId);
    if (mc) return { linked: true, magnetClient: mc };
    // Stored id no longer exists in the magnet DB — fall through to name match.
  }

  const match = await findMagnetClientByBusinessName(project.name);
  if (!match) return { linked: false };

  await prisma.project.update({
    where: { id: project.id },
    data: { magnetClientId: match.id },
  });
  return { linked: true, magnetClient: match };
}

/** Manual override / admin re-link. Pass `null` to disconnect. */
export async function setProjectMagnetClient(
  projectId: string,
  magnetClientId: number | null
): Promise<void> {
  await prisma.project.update({
    where: { id: projectId },
    data: { magnetClientId },
  });
}

/**
 * Resolve a batch of projects → linked magnet clients in one pass.
 * Used by the cross-client overview to attach projectId/Name to each row.
 */
export async function buildProjectLookup(
  magnetClientIds: number[]
): Promise<Map<number, { projectId: string; projectName: string }>> {
  const lookup = new Map<number, { projectId: string; projectName: string }>();
  if (magnetClientIds.length === 0) return lookup;
  const projects = await prisma.project.findMany({
    where: { magnetClientId: { in: magnetClientIds } },
    select: { id: true, name: true, magnetClientId: true },
  });
  for (const p of projects) {
    if (p.magnetClientId != null) {
      lookup.set(p.magnetClientId, { projectId: p.id, projectName: p.name });
    }
  }
  return lookup;
}
