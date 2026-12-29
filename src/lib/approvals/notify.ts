import prisma from "@/lib/prisma";
import { withoutAgencyUsers } from "@/lib/notifications/team-recipients";
import { EmailType } from "@prisma/client";
import { queueEmailWithRoleCheck } from "@/lib/notifications/email-queue";

// Decision notifications target the board creator + its assignees only (not
// the whole team). Deduped; assignee-less boards fall back to creator only.
export function resolveDecisionRecipients(board: {
  createdById: string;
  assigneeIds: string[];
}): string[] {
  const ids = new Set<string>([board.createdById]);
  for (const id of board.assigneeIds) ids.add(id);
  return [...ids];
}

// Fire in-app notifications to the given user ids. CHANGES_REQUESTED also
// queues an email; APPROVED is in-app only (per the agreed routing rules).
export async function notifyDecision(opts: {
  recipientIds: string[];
  projectId: string;
  boardId: string;
  itemRef: string; // itemId or driveFileId — used to highlight the file on open
  boardName: string;
  itemLabel: string;
  decision: "APPROVED" | "CHANGES_REQUESTED";
  reason?: string | null;
  deciderName: string;
}): Promise<void> {
  const title =
    opts.decision === "APPROVED"
      ? `Approved: ${opts.itemLabel}`
      : `Changes requested: ${opts.itemLabel}`;
  const message =
    opts.decision === "APPROVED"
      ? `${opts.deciderName} approved "${opts.itemLabel}" in ${opts.boardName}.`
      : `${opts.deciderName} requested changes on "${opts.itemLabel}" in ${opts.boardName}: ${opts.reason ?? ""}`;

  // Looked up once for a clean email subject ("[Project] Changes requested: …").
  const projectName =
    opts.decision === "CHANGES_REQUESTED"
      ? (await prisma.project.findUnique({ where: { id: opts.projectId }, select: { name: true } }))?.name ?? "Project"
      : "Project";

  const linkUrl = `/projects/${opts.projectId}?tab=approvals&board=${opts.boardId}&item=${encodeURIComponent(opts.itemRef)}`;

  for (const userId of await withoutAgencyUsers(opts.recipientIds)) {
    await prisma.notification.create({
      data: { userId, type: "TASK_UPDATED", title, message, linkUrl },
    });

    if (opts.decision === "CHANGES_REQUESTED") {
      await queueEmailWithRoleCheck(
        userId,
        EmailType.APPROVAL_CHANGES_REQUESTED,
        "APPROVAL_DECISION",
        {
          projectId: opts.projectId,
          metadata: {
            boardName: opts.boardName,
            itemLabel: opts.itemLabel,
            reason: opts.reason ?? "",
            deciderName: opts.deciderName,
            projectName,
          },
        },
      );
    }
  }
}

// Notify linked CLIENT users that items are ready for review (in-app + email).
export async function notifyReviewRequested(opts: {
  projectId: string;
  boardId: string;
  boardName: string;
  pendingCount: number;
}): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: opts.projectId },
    select: { name: true, clientUsers: { select: { id: true } } },
  });
  if (!project) return;

  const linkUrl = `/projects/${opts.projectId}?tab=approvals&board=${opts.boardId}`;

  for (const c of project.clientUsers) {
    await prisma.notification.create({
      data: {
        userId: c.id,
        type: "PROJECT_UPDATED",
        title: `Ready for your review: ${opts.boardName}`,
        message: `${opts.pendingCount} item(s) in ${opts.boardName} need your approval on ${project.name}.`,
        linkUrl,
      },
    });
    await queueEmailWithRoleCheck(
      c.id,
      EmailType.APPROVAL_REVIEW_REQUESTED,
      "APPROVAL_REVIEW_REQUESTED",
      {
        projectId: opts.projectId,
        metadata: {
          boardName: opts.boardName,
          pendingCount: opts.pendingCount,
          projectName: project.name,
        },
      },
    );
  }
}
