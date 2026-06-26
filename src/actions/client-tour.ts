"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export interface ClientTourState {
  /** True only for a CLIENT who has never seen the tour AND whose boards are
   *  still empty (no task cards on any assigned project). */
  shouldAutoStart: boolean;
  /** ISO timestamp of when they finished/skipped, or null. */
  seenAt: string | null;
  /** The project the tour walks through — prefers one still ONBOARDING. Null
   *  when the client has no assigned projects (project phase is then skipped). */
  primaryProjectId: string | null;
}

const EMPTY_STATE: ClientTourState = {
  shouldAutoStart: false,
  seenAt: null,
  primaryProjectId: null,
};

/** Resolve auto-start eligibility + the primary project for the tour. */
export async function getClientTourState(): Promise<ClientTourState> {
  const session = await auth();
  if (!session?.user?.id) return EMPTY_STATE;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, clientTourSeenAt: true },
  });
  if (!user || user.role !== "CLIENT") return EMPTY_STATE;

  const projects = await prisma.project.findMany({
    where: { clientUsers: { some: { id: session.user.id } } },
    select: { id: true, status: true },
    orderBy: { createdAt: "asc" },
  });

  const seenAt = user.clientTourSeenAt?.toISOString() ?? null;

  if (projects.length === 0) {
    // No projects: still let a never-seen client get the dashboard-only tour.
    return {
      shouldAutoStart: user.clientTourSeenAt == null,
      seenAt,
      primaryProjectId: null,
    };
  }

  const projectIds = projects.map((p) => p.id);
  const taskCount = await prisma.task.count({
    where: { projectId: { in: projectIds } },
  });
  const boardsEmpty = taskCount === 0;

  const primary =
    projects.find((p) => p.status === "ONBOARDING") ?? projects[0];

  return {
    shouldAutoStart: user.clientTourSeenAt == null && boardsEmpty,
    seenAt,
    primaryProjectId: primary.id,
  };
}

/** Mark the tour seen (on finish OR skip). Idempotent. CLIENT only. */
export async function markClientTourSeen(): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) return;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, clientTourSeenAt: true },
  });
  if (!user || user.role !== "CLIENT" || user.clientTourSeenAt != null) return;

  await prisma.user.update({
    where: { id: session.user.id },
    data: { clientTourSeenAt: new Date() },
  });
}
