import prisma from "./prisma";

export type TeamRole = "ADMIN" | "MANAGER" | "MEMBER";

export const isTeamRole = (role: unknown): role is TeamRole => role === "ADMIN" || role === "MANAGER" || role === "MEMBER";

/**
 * This user's team role right now, from the database: null when they are deleted, switched off or not
 * on our team. auth() asks this on every request. A live stream asks it again while it is open (there
 * is no request any more then, so it can't use auth()).
 */
export async function activeTeamRole(userId: string): Promise<TeamRole | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
  return user?.isActive && isTeamRole(user.role) ? user.role : null;
}
