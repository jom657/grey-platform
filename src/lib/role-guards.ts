import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

// Rejects when the current session user has role=CLIENT. CLIENT users can read
// boards and add comments but never mutate tasks/subtasks/attachments.
// Returns the resolved role on success so callers can branch further.
export async function rejectIfClient(): Promise<
  { ok: true; role: string; userId: string } | { ok: false; error: string }
> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user) return { ok: false, error: "Unauthorized" };
  if (user.role === "CLIENT") return { ok: false, error: "Forbidden" };
  return { ok: true, role: user.role, userId: session.user.id };
}

export type ClientTicketAccess =
  | { kind: "client"; userId: string }
  | { kind: "team"; userId: string; role: "ADMIN" | "MANAGER" | "MEMBER" };

// Access gate for the Client Requests surface. Throws on no session or no
// access — callers should treat the throw as the forbidden path. Returning a
// discriminated union lets the caller branch on CLIENT vs team without
// re-querying.
export async function requireClientTicketAccess(
  projectId: string,
): Promise<ClientTicketAccess> {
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
      OR: [
        { ownerId: session.user.id },
        { members: { some: { id: session.user.id } } },
      ],
    },
    select: { id: true },
  });
  if (!member) throw new Error("Forbidden");

  return {
    kind: "team",
    userId: session.user.id,
    role: user.role as "MANAGER" | "MEMBER",
  };
}

// True only when the task is a client request, the user is its creator, and
// no non-creator comments exist yet. Gates CLIENT-only edit + attachment paths.
export async function canModifyClientTicket(
  taskId: string,
  userId: string,
): Promise<boolean> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      creatorId: true,
      subproject: { select: { isClientRequests: true } },
    },
  });
  if (!task) return false;
  if (!task.subproject?.isClientRequests) return false;
  if (task.creatorId !== userId) return false;

  const teamComments = await prisma.comment.count({
    where: { taskId, NOT: { authorId: userId } },
  });
  return teamComments === 0;
}

export { requireApprovalAccess, type ApprovalAccess } from "@/lib/approvals/access";

// Onboarding shares the client-tickets access rule exactly (a CLIENT must be
// linked to the project; any team member is allowed). Aliased for call-site
// clarity in the onboarding actions.
export const requireOnboardingAccess = requireClientTicketAccess;
export type OnboardingAccess = ClientTicketAccess;
