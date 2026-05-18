"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export type ActivityEntry = {
  id: string;
  type: string;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
  taskId: string | null;
  subprojectId: string | null;
  user: { id: string; name: string | null; image: string | null };
};

// ── Shared access check ────────────────────────────────────────────────────
async function hasProjectAccess(projectId: string, userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === "ADMIN") return true;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      ownerId: true,
      members: { where: { id: userId }, select: { id: true } },
      // CLIENT users get read access via the dedicated clientUsers relation.
      clientUsers: { where: { id: userId }, select: { id: true } },
    },
  });
  if (!project) return false;
  return (
    project.ownerId === userId ||
    project.members.length > 0 ||
    project.clientUsers.length > 0
  );
}

function parseEntries(
  rows: {
    id: string;
    type: string;
    metadata: string | null;
    createdAt: Date;
    taskId: string | null;
    subprojectId: string | null;
    user: { id: string; name: string | null; image: string | null };
  }[]
): ActivityEntry[] {
  return rows.map((row) => ({
    ...row,
    metadata: row.metadata
      ? (JSON.parse(row.metadata) as Record<string, unknown>)
      : null,
  }));
}

// ── Project-level: all activity for a project (latest 100) ────────────────
export async function getProjectActivity(
  projectId: string
): Promise<ActivityEntry[]> {
  const session = await auth();
  if (!session?.user) return [];
  if (!(await hasProjectAccess(projectId, session.user.id))) return [];

  const rows = await prisma.activityLog.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      type: true,
      metadata: true,
      createdAt: true,
      taskId: true,
      subprojectId: true,
      user: { select: { id: true, name: true, image: true } },
    },
  });

  return parseEntries(rows);
}

// ── Subproject-level: activity scoped to one board (latest 100) ───────────
export async function getSubprojectActivity(
  projectId: string,
  subprojectId: string
): Promise<ActivityEntry[]> {
  const session = await auth();
  if (!session?.user) return [];
  if (!(await hasProjectAccess(projectId, session.user.id))) return [];

  const rows = await prisma.activityLog.findMany({
    where: { subprojectId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      type: true,
      metadata: true,
      createdAt: true,
      taskId: true,
      subprojectId: true,
      user: { select: { id: true, name: true, image: true } },
    },
  });

  return parseEntries(rows);
}
