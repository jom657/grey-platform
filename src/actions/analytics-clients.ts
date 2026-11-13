"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import {
  listAllClients,
  getMagnetClient,
  updateMagnetClient,
  createMagnetClient,
  deleteMagnetClient,
  type MagnetClientRow,
} from "@/lib/magnet/clients-admin";
import {
  magnetClientPatchSchema,
  magnetClientCreateSchema,
  LINK_CONFLICT_MARKER,
} from "@/lib/magnet/clients-admin-schema";
import { isMagnetConfigured } from "@/lib/magnet/db";

export type LinkedProject = { id: string; name: string } | null;

export type ClientWithProject = MagnetClientRow & {
  linkedProject: LinkedProject;
};

async function joinProjects(
  rows: MagnetClientRow[]
): Promise<ClientWithProject[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const projects = await prisma.project.findMany({
    where: { magnetClientId: { in: ids } },
    select: { id: true, name: true, magnetClientId: true },
  });
  const byClientId = new Map<number, { id: string; name: string }>();
  for (const p of projects) {
    if (p.magnetClientId != null && !byClientId.has(p.magnetClientId)) {
      byClientId.set(p.magnetClientId, { id: p.id, name: p.name });
    }
  }
  return rows.map((r) => ({
    ...r,
    linkedProject: byClientId.get(r.id) ?? null,
  }));
}

export async function listClientsWithProjects(): Promise<ClientWithProject[]> {
  await requireAdminOrManager();
  if (!isMagnetConfigured()) return [];
  const rows = await listAllClients();
  return joinProjects(rows);
}

export async function getClientWithProject(
  id: number
): Promise<ClientWithProject | null> {
  await requireAdminOrManager();
  const row = await getMagnetClient(id);
  if (!row) return null;
  const [joined] = await joinProjects([row]);
  return joined ?? null;
}

export async function updateClient(
  id: number,
  patch: unknown
): Promise<ClientWithProject> {
  await requireAdminOrManager();
  const parsed = magnetClientPatchSchema.parse(patch);
  // A white-label client's accounts are read with the agency's logins, never
  // ours: its platform ids are managed by the client sync, not typed in here.
  const PLATFORM_IDS = ["ga_id", "fb_account_id", "google_ads_id", "lsa_customer_id", "gbp_location_ids"] as const;
  if (PLATFORM_IDS.some((k) => parsed[k] != null)) {
    const account = await prisma.clientAccount.findUnique({
      where: { magnetClientId: id },
      select: { agency: { select: { kind: true } } },
    });
    if (account?.agency.kind === "WHITE_LABEL") {
      throw new Error("This is a white label client: set its account ids on the client in MagnetOS, not here");
    }
  }
  const row = await updateMagnetClient(id, parsed);
  const [joined] = await joinProjects([row]);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  return joined!;
}

export async function createClient(
  input: unknown
): Promise<ClientWithProject> {
  await requireAdminOrManager();
  const parsed = magnetClientCreateSchema.parse(input);
  const row = await createMagnetClient(parsed);
  const [joined] = await joinProjects([row]);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  return joined!;
}

/**
 * Hard-deletes a magnet client and clears any Project.magnetClientId pointing
 * to it (the FK is by value, not enforced — so we sweep stale links ourselves).
 * Magnet DB may reject the DELETE if other tables (lsa_leads, etc.) reference
 * this client.id with a FK; the error message bubbles up to the UI.
 */
export async function deleteClient(id: number): Promise<void> {
  await requireAdminOrManager();
  await deleteMagnetClient(id);
  await prisma.project.updateMany({
    where: { magnetClientId: id },
    data: { magnetClientId: null },
  });
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
}

export type ProjectOption = {
  id: string;
  name: string;
  magnetClientId: number | null;
};

export async function listProjectsForPicker(): Promise<ProjectOption[]> {
  await requireAdminOrManager();
  const projects = await prisma.project.findMany({
    select: { id: true, name: true, magnetClientId: true },
    orderBy: { name: "asc" },
  });
  return projects;
}

/**
 * Pivots on the magnet client. Distinct from linkProjectToMagnetClient
 * which pivots on the project.
 *
 * - projectId === null  → clear every Project whose magnetClientId === magnetClientId.
 * - projectId !== null  → if target project already has a different magnetClientId
 *   and opts.reassign !== true, throw an Error tagged with LINK_CONFLICT_MARKER
 *   in its message so the UI can detect it across the server-action boundary
 *   (Next.js strips custom error classes on transport).
 *   Otherwise: clear any other project currently holding this magnetClientId,
 *   then set target = magnetClientId. All in one transaction.
 */
export async function linkMagnetClientToProject(
  magnetClientId: number,
  projectId: string | null,
  opts: { reassign?: boolean } = {}
): Promise<void> {
  await requireAdminOrManager();

  if (projectId === null) {
    await prisma.project.updateMany({
      where: { magnetClientId },
      data: { magnetClientId: null },
    });
    revalidatePath("/analytics/clients");
    revalidatePath("/analytics");
    return;
  }

  await prisma.$transaction(async (tx) => {
    const target = await tx.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, magnetClientId: true },
    });
    if (!target) throw new Error(`Project ${projectId} not found`);

    if (
      target.magnetClientId != null &&
      target.magnetClientId !== magnetClientId &&
      !opts.reassign
    ) {
      throw new Error(
        `${LINK_CONFLICT_MARKER}: Project "${target.name}" is already linked to magnet client #${target.magnetClientId}`
      );
    }

    await tx.project.updateMany({
      where: { magnetClientId, NOT: { id: projectId } },
      data: { magnetClientId: null },
    });

    await tx.project.update({
      where: { id: projectId },
      data: { magnetClientId },
    });
  });

  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  revalidatePath(`/projects/${projectId}`);
}
