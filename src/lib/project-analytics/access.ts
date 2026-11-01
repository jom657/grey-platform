import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export type ProjectAnalyticsAccess = {
  userId: string;
  role: string;
  isClient: boolean;
  magnetClientId: number | null;
  clientAccountId: string | null;
};

/**
 * Who may read the project Analytics tab: ADMIN/MANAGER, the project owner or
 * members, or one of the project's CLIENT users. Throws otherwise.
 */
export async function requireProjectAnalyticsAccess(projectId: string): Promise<ProjectAnalyticsAccess> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const userId = session.user.id;

  const [project, user] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        magnetClientId: true,
        clientAccountId: true,
        ownerId: true,
        members: { where: { id: userId }, select: { id: true } },
        clientUsers: { where: { id: userId }, select: { id: true } },
      },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
  ]);
  if (!project) throw new Error("Project not found");
  const role = user?.role ?? "";
  const isClient = role === "CLIENT";
  const allowed = isClient
    ? project.clientUsers.length > 0
    : role === "ADMIN" ||
      role === "MANAGER" ||
      project.ownerId === userId ||
      project.members.length > 0;
  if (!allowed) throw new Error("Forbidden");
  return {
    userId,
    role,
    isClient,
    magnetClientId: project.magnetClientId,
    clientAccountId: project.clientAccountId,
  };
}
