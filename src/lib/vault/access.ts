import prisma from "@/lib/prisma";

export const TEAM_ROLES: ReadonlySet<string> = new Set(["ADMIN", "MANAGER", "MEMBER"]);

/**
 * Who may reveal a project's client credentials: any team role, or a CLIENT
 * user linked to that project (same rule as the client portal). Throws
 * "Forbidden" otherwise.
 */
export async function resolveProjectRevealAccess(
  projectId: string,
  userId: string
): Promise<{ role: string; clientAccountId: string | null }> {
  const [user, project] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.project.findUnique({
      where: { id: projectId },
      select: { clientAccountId: true, clientUsers: { where: { id: userId }, select: { id: true } } },
    }),
  ]);
  if (!user || !project) throw new Error("Forbidden");
  if (TEAM_ROLES.has(user.role)) return { role: user.role, clientAccountId: project.clientAccountId };
  if (user.role === "CLIENT" && project.clientUsers.length > 0)
    return { role: user.role, clientAccountId: project.clientAccountId };
  throw new Error("Forbidden");
}
