/**
 * Shared helpers for session-based project API routes.
 */
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { NextResponse } from "next/server";

type AccessResult =
  | { error: NextResponse; userId: null; projectId: null; isAdmin: false; isManager: false; isOwner: false }
  | { error: null; userId: string; projectId: string; isAdmin: boolean; isManager: boolean; isOwner: boolean };

/** Auth + project-membership check. Returns an error response or the resolved IDs/flags. */
export async function getProjectAccess(projectId: string): Promise<AccessResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return {
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
      userId: null,
      projectId: null,
      isAdmin: false,
      isManager: false,
      isOwner: false,
    };
  }

  const [project, dbUser] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        ownerId: true,
        clientUsers: { where: { id: session.user.id }, select: { id: true } },
      },
    }),
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    }),
  ]);

  if (!project) {
    return {
      error: NextResponse.json({ error: "Project not found" }, { status: 404 }),
      userId: null,
      projectId: null,
      isAdmin: false,
      isManager: false,
      isOwner: false,
    };
  }

  const isAdmin = dbUser?.role === "ADMIN";
  const isClient = dbUser?.role === "CLIENT";
  const isOwner = project.ownerId === session.user.id;
  const isLinkedClient = project.clientUsers.length > 0;

  // Team roles (ADMIN/MANAGER/MEMBER) can reach any project; CLIENT users
  // only the projects they're explicitly linked to.
  if (isClient && !isLinkedClient) {
    return {
      error: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
      userId: null,
      projectId: null,
      isAdmin: false,
      isManager: false,
      isOwner: false,
    };
  }

  return {
    error: null,
    userId: session.user.id,
    projectId: project.id,
    isAdmin,
    isOwner,
    isManager: isAdmin || dbUser?.role === "MANAGER" || isOwner,
  };
}

/** Upserts the ProjectOverview row (ensures it always exists). */
export async function ensureOverview(projectId: string) {
  return prisma.projectOverview.upsert({
    where: { projectId },
    create: { projectId },
    update: {},
  });
}
