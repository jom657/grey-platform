"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { connect, disconnect, getSocket, getStatus } from "@/lib/whatsapp/connection";
import { revalidatePath } from "next/cache";

// ── Connection ────────────────────────────────────────────────────────────

export async function getWhatsappStatus() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };
  return getStatus();
}

export async function initiateWhatsappConnect() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  await connect();
  return { success: true };
}

export async function disconnectWhatsapp() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  await disconnect();
  revalidatePath("/admin/whatsapp");
  return { success: true };
}

// ── Groups ────────────────────────────────────────────────────────────────

export async function getAvailableGroups(): Promise<
  { error: string } | { groups: { id: string; name: string }[] }
> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  const sock = getSocket();
  if (!sock) return { error: "WhatsApp not connected" };

  try {
    const groups = await sock.groupFetchAllParticipating();
    return {
      groups: Object.entries(groups).map(([id, meta]) => ({
        id,
        name: (meta as { subject: string }).subject,
      })),
    };
  } catch {
    return { error: "Failed to fetch groups" };
  }
}

// ── Project Linking ───────────────────────────────────────────────────────

export async function linkGroupToProject(
  waGroupId: string,
  projectId: string,
  defaultSubprojectId?: string | null
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (project?.ownerId !== session.user.id) return { error: "Forbidden" };
  }

  // Get group metadata for name
  const sock = getSocket();
  let name = waGroupId;
  if (sock) {
    try {
      const meta = await sock.groupMetadata(waGroupId);
      name = meta.subject;
    } catch (err) {
      console.warn("[WhatsApp] could not fetch group metadata:", err);
    }
  }

  await prisma.whatsappGroup.upsert({
    where: { projectId },
    create: { waGroupId, name, projectId, defaultSubprojectId: defaultSubprojectId ?? null },
    update: { waGroupId, name, defaultSubprojectId: defaultSubprojectId ?? null },
  });

  revalidatePath(`/projects/${projectId}/settings`);
  return { success: true };
}

export async function updateGroupDefaultSubproject(
  projectId: string,
  defaultSubprojectId: string | null
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (project?.ownerId !== session.user.id) return { error: "Forbidden" };
  }

  await prisma.whatsappGroup.update({
    where: { projectId },
    data: { defaultSubprojectId },
  });

  revalidatePath(`/projects/${projectId}/settings`);
  return { success: true };
}

export async function unlinkGroupFromProject(
  projectId: string
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (project?.ownerId !== session.user.id) return { error: "Forbidden" };
  }

  await prisma.whatsappGroup.deleteMany({ where: { projectId } });
  revalidatePath(`/projects/${projectId}/settings`);
  return { success: true };
}

export async function getProjectWhatsappGroup(projectId: string) {
  const session = await auth();
  if (!session?.user) return null;
  return prisma.whatsappGroup.findUnique({ where: { projectId } });
}

export async function getProjectSubprojects(projectId: string) {
  const session = await auth();
  if (!session?.user) return [];
  return prisma.subproject.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
    select: { id: true, name: true },
  });
}

// ── Messages ──────────────────────────────────────────────────────────────

export async function getWhatsappMessages(projectId: string, limit = 50) {
  const session = await auth();
  if (!session?.user) return [];

  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) return [];

  return prisma.whatsappMessage.findMany({
    where: { groupId: group.id },
    orderBy: { timestamp: "asc" },
    take: limit,
  });
}
