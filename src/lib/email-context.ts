// The email context for mail addressed to a platform user (Task E1). Team
// members and agency staff get team email (the grey account in the platform's
// name). A CLIENT user is a client: the mail goes as the agency of the project
// it is about, else of the user's first portal project. A CLIENT user with no
// project gets an empty context, which sendEmail refuses.
//
// Task E2: digests for a CLIENT user are split per agency (digestGroupsForUser):
// one digest per agency the user is a client of, each in that agency's name and
// listing only that agency's projects, so one digest never mixes two agencies.
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { TEAM_EMAIL, type EmailContext } from "@/lib/email";
import { getAgencyBrand, brandForContext, type AgencyBrand } from "@/lib/platform/agency-brand";
import type { ClientEmailKind } from "@/lib/platform/sender";

/**
 * `kind` marks client mail the recipient asked for ("requested": sign-in code,
 * password reset), which the 7-day notice doesn't hold (clientEmailGate).
 * Omitted = automatic. Team mail ignores it.
 */
export async function emailContextForUser(
  userId: string,
  projectId?: string | null,
  kind?: ClientEmailKind,
): Promise<EmailContext> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, clientOf: { select: { id: true }, orderBy: { createdAt: "asc" }, take: 1 } },
  });
  if (!user || user.role !== "CLIENT") return TEAM_EMAIL;
  const withKind = kind ? { kind } : {};
  if (projectId) return { projectId, ...withKind };
  const first = user.clientOf[0];
  return first ? { projectId: first.id, ...withKind } : {};
}

/** The brand on a user's email: the agency's for client mail, null (platform brand) for team mail. */
export async function emailBrandForUser(context: EmailContext): Promise<AgencyBrand | null> {
  if (context === TEAM_EMAIL) return null;
  return brandForContext(context);
}

export type DigestGroup = {
  /** null = team digest (everything, platform's name). */
  agencyId: string | null;
  context: EmailContext;
  brand: AgencyBrand | null;
  /**
   * Queued mail about no task and no project goes in this group (E2 review):
   * the agency of the client's oldest portal project, so it never sits PENDING.
   */
  includeUnscoped: boolean;
};

/**
 * One group per digest to send. Team: one team digest. Agency staff: none. CLIENT
 * user: one per agency of their portal projects, ordered by agency id (stable).
 * A CLIENT user with no project gets none.
 */
export async function digestGroupsForUser(userId: string): Promise<DigestGroup[]> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, clientOf: { select: { agencyId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
  });
  // Agency staff (portal users) get no team digest.
  if (user?.role === "AGENCY") return [];
  if (!user || user.role !== "CLIENT") return [{ agencyId: null, context: TEAM_EMAIL, brand: null, includeUnscoped: true }];
  const agencyIds = [...new Set(user.clientOf.map((p) => p.agencyId))].sort();
  // clientOf is ordered oldest first: its agency takes the unscoped queued mail.
  const oldest = user.clientOf[0]?.agencyId ?? null;
  return Promise.all(
    agencyIds.map(async (agencyId) => ({
      agencyId,
      context: { agencyId },
      brand: await getAgencyBrand(agencyId),
      includeUnscoped: agencyId === oldest,
    })),
  );
}

/** Tasks of one agency's projects (no filter for the team digest). */
export function taskAgencyWhere(agencyId: string | null): Prisma.TaskWhereInput {
  return agencyId ? { project: { agencyId } } : {};
}

/**
 * Queued emails about one agency's projects (no filter for the team digest).
 * `includeUnscoped` also takes queued mail about no task and no project (the
 * oldest-project agency's group), so a CLIENT's such mail is never stranded.
 */
export function queueAgencyWhere(agencyId: string | null, includeUnscoped = false): Prisma.EmailQueueWhereInput {
  if (!agencyId) return {};
  return {
    OR: [
      { task: { project: { agencyId } } },
      { taskId: null, project: { agencyId } },
      ...(includeUnscoped ? [{ taskId: null, projectId: null }] : []),
    ],
  };
}
