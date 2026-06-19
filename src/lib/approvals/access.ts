import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export type ApprovalAccess =
  | { kind: "client"; userId: string }
  | { kind: "team"; userId: string; role: "ADMIN" | "MANAGER" | "MEMBER" };

// Access gate for the Approvals surface. Throws on no session / no access —
// callers treat the throw as the forbidden path. Team = ADMIN/MANAGER/MEMBER
// project members (manage boards). Client = a Project.clientUsers member
// (decide only). Mirrors requireClientTicketAccess in role-guards.ts.
export async function requireApprovalAccess(projectId: string): Promise<ApprovalAccess> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user) throw new Error("Unauthorized");

  if (user.role === "CLIENT") {
    const linked = await prisma.project.findFirst({
      where: { id: projectId, clientUsers: { some: { id: session.user.id } } },
      select: { id: true },
    });
    if (!linked) throw new Error("Forbidden");
    return { kind: "client", userId: session.user.id };
  }

  if (user.role === "ADMIN") {
    return { kind: "team", userId: session.user.id, role: "ADMIN" };
  }

  const member = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [{ ownerId: session.user.id }, { members: { some: { id: session.user.id } } }],
    },
    select: { id: true },
  });
  if (!member) throw new Error("Forbidden");

  return { kind: "team", userId: session.user.id, role: user.role as "MANAGER" | "MEMBER" };
}
