// Who on the team may connect an agency's reporting login: active ADMIN or
// MANAGER only (a team MEMBER may not). Used by startReportingLogin and the
// Google callback's admin branch, so both read the real role from the database.
import prisma from "@/lib/prisma";

export async function teamMayConnectReportingLogin(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
  return !!user && user.isActive === true && (user.role === "ADMIN" || user.role === "MANAGER");
}
