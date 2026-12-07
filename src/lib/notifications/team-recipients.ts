import prisma from "@/lib/prisma";

/**
 * Agency staff (role AGENCY) share the team's task tables but must never get
 * team notifications (email, in-app, reminders). Team-side senders use these.
 */
export async function isAgencyUser(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  return user?.role === "AGENCY";
}

/** Removes AGENCY users from a recipient list (one query, order kept). */
export async function withoutAgencyUsers(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const agency = await prisma.user.findMany({
    where: { id: { in: userIds }, role: "AGENCY" },
    select: { id: true },
  });
  if (agency.length === 0) return userIds;
  const drop = new Set(agency.map((u: { id: string }) => u.id));
  return userIds.filter((id) => !drop.has(id));
}
