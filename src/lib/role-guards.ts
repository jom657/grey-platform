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
      select: { id: true, clientAccount: { select: { status: true } } },
    });
    if (!linked) throw new Error("Forbidden");
    // Cancelled-client lockdown: block portal access when the client is ARCHIVED.
    if (linked.clientAccount?.status === "ARCHIVED") throw new Error("Account paused");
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

export type OnboardingAccess = ClientTicketAccess;

// Access gate for the onboarding / Forms surface. Mirrors the project page +
// Client Details tab (ensureProjectAccess): ANY team role (ADMIN/MANAGER/MEMBER)
// may access onboarding for ANY project; a CLIENT must be linked to the project.
//
// Deliberately looser than requireClientTicketAccess, which member-scopes
// MANAGER/MEMBER. The Forms tab is shown to every team role, so a manager who
// isn't an explicit project member would otherwise see an empty Forms tab while
// an admin sees the real data — the data guard must match the tab's visibility.
export async function requireOnboardingAccess(
  projectId: string,
): Promise<OnboardingAccess> {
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
      select: { id: true, clientAccount: { select: { status: true } } },
    });
    if (!linked) throw new Error("Forbidden");
    // Cancelled-client lockdown: block portal access when the client is ARCHIVED.
    if (linked.clientAccount?.status === "ARCHIVED") throw new Error("Account paused");
    return { kind: "client", userId: session.user.id };
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) throw new Error("Not found");

  return {
    kind: "team",
    userId: session.user.id,
    role: user.role as "ADMIN" | "MANAGER" | "MEMBER",
  };
}
