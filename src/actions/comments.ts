"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { withoutAgencyUsers } from "@/lib/notifications/team-recipients";
import { queueEmail, queueEmailWithRoleCheck } from "@/lib/notifications/email-queue";
import { createMentionNotifications, createRoleFilteredMentionNotifications } from "./notifications";
import { filterRecipientsByRole, isContentClientSafe } from "@/lib/notification-permissions";
import { logActivity, ActivityTypes } from "@/lib/activity";

export interface CommentState {
  error?: string;
  success?: boolean;
  comment?: {
    id: string;
    content: string;
    taskId: string;
    authorId: string;
    createdAt: Date;
    updatedAt: Date;
    author: {
      id: string;
      name: string | null;
      email: string;
      image: string | null;
    };
  };
}

/**
 * Extract @mentioned user IDs from comment content
 * Looks for patterns like @userId or @[User Name](userId)
 */
function extractMentionedUserIds(content: string): string[] {
  const mentionPattern = /@\[([^\]]+)\]\(([^)]+)\)/g;
  const userIds: string[] = [];
  let match;

  while ((match = mentionPattern.exec(content)) !== null) {
    userIds.push(match[2]);
  }

  return [...new Set(userIds)];
}

export async function createComment(
  taskId: string,
  content: string
): Promise<CommentState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  if (!content || content.trim().length === 0) {
    return { error: "Comment content is required" };
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        projectId: true,
        subprojectId: true,
        title: true,
        assignees: { select: { id: true } },
        creatorId: true,
      },
    });

    if (!task) {
      return { error: "Task not found" };
    }

    const created = await prisma.comment.create({
      data: {
        content: content.trim(),
        taskId,
        authorId: session.user.id,
      },
      include: {
        author: {
          select: { id: true, name: true, email: true, image: true },
        },
      },
    });

    // Get commenter info for email
    const commenterName = created.author.name || created.author.email || "Someone";

    // Create preview of comment for email (truncate to 200 chars)
    const commentPreview = content.trim().length > 200
      ? content.trim().substring(0, 200) + "..."
      : content.trim();

    // Extract mentioned user IDs from comment content
    const mentionedUserIds = extractMentionedUserIds(content);

    // Check if content is safe for clients (doesn't contain [INTERNAL])
    const clientSafe = isContentClientSafe(content);

    // Filter mentions by role - clients can only receive client-safe mentions
    const filteredMentionIds = await filterRecipientsByRole(
      "MENTIONED",
      mentionedUserIds.filter((id) => id !== session.user.id),
      { isClientSafe: clientSafe }
    );

    // Queue email for filtered mentioned users
    for (const mentionedUserId of filteredMentionIds) {
      await queueEmailWithRoleCheck(
        mentionedUserId,
        "MENTION",
        "MENTIONED",
        {
          taskId,
          metadata: {
            mentionerName: commenterName,
            commentPreview,
          },
        },
        { isClientSafe: clientSafe }
      );
    }

    // Create in-app mention notifications for filtered users
    if (filteredMentionIds.length > 0) {
      await createRoleFilteredMentionNotifications(taskId, filteredMentionIds);
    }

    // Queue email for all task assignees (if not the commenter and not already mentioned)
    const assigneeIds = task.assignees.map((a) => a.id);
    for (const assigneeId of assigneeIds) {
      if (
        assigneeId !== session.user.id &&
        !mentionedUserIds.includes(assigneeId)
      ) {
        await queueEmailWithRoleCheck(
          assigneeId,
          "COMMENT_ADDED",
          "COMMENT_ADDED",
          {
            taskId,
            metadata: {
              commenterName,
              commentPreview,
            },
          },
          { isMentioned: false }
        );
      }
    }

    // Queue email for task creator (if not an assignee, not commenter, and not mentioned)
    if (
      task.creatorId &&
      task.creatorId !== session.user.id &&
      !assigneeIds.includes(task.creatorId) &&
      !mentionedUserIds.includes(task.creatorId)
    ) {
      await queueEmailWithRoleCheck(
        task.creatorId,
        "COMMENT_ADDED",
        "COMMENT_ADDED",
        {
          taskId,
          metadata: {
            commenterName,
            commentPreview,
          },
        },
        { isMentioned: false }
      );
    }

    // ── Client ticket counter-party auto-notification ──────────────────
    // Tasks that live in an isClientRequests subproject get a different
    // notification lane: every comment auto-notifies the other side,
    // bypassing the @mention gate.
    //   - CLIENT commented → notify owner + members[] (skip other clients)
    //   - Team commented   → notify the submitting CLIENT (task.creatorId)
    const ticketContext = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        creatorId: true,
        title: true,
        subproject: { select: { isClientRequests: true } },
        project: {
          select: {
            ownerId: true,
            members: { select: { id: true } },
            clientUsers: { select: { id: true } },
          },
        },
      },
    });

    if (ticketContext?.subproject?.isClientRequests) {
      const clientIds = new Set(ticketContext.project.clientUsers.map((c) => c.id));
      const commenterIsClient = clientIds.has(session.user.id);

      if (commenterIsClient) {
        const teamRecipients = new Set<string>();
        teamRecipients.add(ticketContext.project.ownerId);
        for (const m of ticketContext.project.members) teamRecipients.add(m.id);
        teamRecipients.delete(session.user.id);

        for (const userId of await withoutAgencyUsers([...teamRecipients])) {
          await queueEmailWithRoleCheck(
            userId,
            "COMMENT_ADDED",
            "COMMENT_ADDED",
            {
              taskId,
              metadata: {
                commenterName,
                commentPreview,
                ticketReply: true,
                ticketTitle: ticketContext.title,
              },
            },
            { isMentioned: true }, // bypass mentionedOnly gate for ticket replies
          );
          await prisma.notification.create({
            data: {
              userId,
              type: "MENTION",
              title: `${commenterName} replied on '${ticketContext.title}'`,
              message: commentPreview,
              taskId,
            },
          });
        }
      } else if (
        ticketContext.creatorId &&
        ticketContext.creatorId !== session.user.id
      ) {
        await queueEmailWithRoleCheck(
          ticketContext.creatorId,
          "COMMENT_ADDED",
          "COMMENT_ADDED",
          {
            taskId,
            metadata: {
              commenterName,
              commentPreview,
              ticketReply: true,
              ticketTitle: ticketContext.title,
            },
          },
          { isMentioned: true, isClientSafe: true },
        );
        await prisma.notification.create({
          data: {
            userId: ticketContext.creatorId,
            type: "MENTION",
            title: `${commenterName} replied on your request '${ticketContext.title}'`,
            message: commentPreview,
            taskId,
          },
        });
      }
    }

    logActivity({
      projectId: task.projectId,
      subprojectId: task.subprojectId,
      taskId,
      userId: session.user.id,
      type: ActivityTypes.COMMENT_ADDED,
      metadata: { taskTitle: task.title, preview: content.trim().slice(0, 80) },
    });

    revalidatePath(`/projects/${task.projectId}`);
    return {
      success: true,
      comment: {
        id: created.id,
        content: created.content,
        taskId: created.taskId,
        authorId: created.authorId,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
        author: created.author,
      },
    };
  } catch {
    return { error: "Failed to create comment" };
  }
}

export async function updateComment(
  commentId: string,
  content: string
): Promise<CommentState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  if (!content || content.trim().length === 0) {
    return { error: "Comment content is required" };
  }

  try {
    const comment = await prisma.comment.findUnique({
      where: { id: commentId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!comment) {
      return { error: "Comment not found" };
    }

    if (comment.authorId !== session.user.id) {
      return { error: "You can only edit your own comments" };
    }

    await prisma.comment.update({
      where: { id: commentId },
      data: { content: content.trim() },
    });

    revalidatePath(`/projects/${comment.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to update comment" };
  }
}

export async function deleteComment(commentId: string): Promise<CommentState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const comment = await prisma.comment.findUnique({
      where: { id: commentId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!comment) {
      return { error: "Comment not found" };
    }

    if (comment.authorId !== session.user.id) {
      return { error: "You can only delete your own comments" };
    }

    await prisma.comment.delete({
      where: { id: commentId },
    });

    revalidatePath(`/projects/${comment.task.projectId}`);
    return { success: true };
  } catch {
    return { error: "Failed to delete comment" };
  }
}
