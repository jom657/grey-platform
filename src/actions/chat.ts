"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { withoutAgencyUsers } from "@/lib/notifications/team-recipients";
import { queueEmail } from "@/lib/notifications/email-queue";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MessageAttachment = {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
  driveFileId: string | null;
  storageType: string;
};

export type MessageEntry = {
  id: string;
  projectId: string;
  content: string;
  replyToId: string | null;
  createdAt: Date;
  updatedAt: Date;
  author: { id: string; name: string | null; image: string | null };
  replyTo: {
    id: string;
    content: string;
    author: { id: string; name: string | null };
  } | null;
  attachments: MessageAttachment[];
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getSessionUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user;
}

async function hasProjectAccess(userId: string, projectId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  // Team roles (ADMIN/MANAGER/MEMBER) can reach any project's chat.
  if (user?.role !== "CLIENT") return true;

  // CLIENT users are not part of the team chat (preserves prior behavior).
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      ownerId: true,
      members: { where: { id: userId }, select: { id: true } },
    },
  });
  if (!project) return false;
  return project.ownerId === userId || project.members.length > 0;
}

const MESSAGE_INCLUDE = {
  author: { select: { id: true, name: true, image: true } },
  replyTo: {
    select: {
      id: true,
      content: true,
      author: { select: { id: true, name: true } },
    },
  },
  attachments: true,
} as const;

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export async function getProjectMessages(projectId: string): Promise<MessageEntry[]> {
  const user = await getSessionUser();
  if (!user) return [];

  const ok = await hasProjectAccess(user.id, projectId);
  if (!ok) return [];

  return prisma.projectMessage.findMany({
    where: { projectId },
    include: MESSAGE_INCLUDE,
    orderBy: { createdAt: "asc" },
    take: 100,
  });
}

export async function sendProjectMessage(params: {
  projectId: string;
  content: string;
  replyToId?: string;
  mentionedUserIds?: string[];
  attachments?: Array<{
    filename: string;
    originalName: string;
    mimeType: string;
    size: number;
    url: string;
    driveFileId?: string | null;
    storageType?: string;
  }>;
}): Promise<{ success: boolean; message?: MessageEntry; error?: string }> {
  const user = await getSessionUser();
  if (!user) return { error: "Unauthorized", success: false };

  const { projectId, content, replyToId, mentionedUserIds = [], attachments = [] } = params;

  if (!content.trim() && attachments.length === 0) {
    return { error: "Message cannot be empty", success: false };
  }

  const ok = await hasProjectAccess(user.id, projectId);
  if (!ok) return { error: "Access denied", success: false };

  try {
    const message = await prisma.projectMessage.create({
      data: {
        projectId,
        authorId: user.id,
        content: content.trim(),
        replyToId: replyToId ?? null,
        attachments: attachments.length > 0
          ? {
              createMany: {
                data: attachments.map((a) => ({
                  filename: a.filename,
                  originalName: a.originalName,
                  mimeType: a.mimeType,
                  size: a.size,
                  url: a.url,
                  driveFileId: a.driveFileId ?? null,
                  storageType: a.storageType ?? "local",
                })),
              },
            }
          : undefined,
      },
      include: MESSAGE_INCLUDE,
    });

    const senderName = user.name || user.email || "Someone";

    // Notify @mentioned users (excluding self)
    const uniqueMentions = [...new Set(mentionedUserIds)].filter((id) => id !== user.id);
    if (uniqueMentions.length > 0) {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { name: true },
      });
      for (const mentionedId of await withoutAgencyUsers(uniqueMentions)) {
        await prisma.notification.create({
          data: {
            userId: mentionedId,
            type: "CHAT_MENTION",
            title: "You were mentioned in chat",
            message: `${senderName} mentioned you: "${content.trim().slice(0, 80)}"`,
            taskId: null,
          },
        });
        // Send instant email notification for chat mention
        await queueEmail(mentionedId, "MENTION", {
          projectId,
          metadata: {
            mentionerName: senderName,
            projectName: project?.name || "",
            commentPreview: content.trim().slice(0, 200),
          },
        });
      }
    }

    // Notify parent message author on reply (if different from sender)
    if (replyToId) {
      const parent = await prisma.projectMessage.findUnique({
        where: { id: replyToId },
        select: { authorId: true },
      });
      if (parent && parent.authorId !== user.id) {
        await prisma.notification.create({
          data: {
            userId: parent.authorId,
            type: "CHAT_REPLY",
            title: "New reply to your message",
            message: `${senderName} replied: "${content.trim().slice(0, 80)}"`,
            taskId: null,
          },
        });
      }
    }

    return { success: true, message };
  } catch {
    return { error: "Failed to send message", success: false };
  }
}

export async function deleteProjectMessage(
  messageId: string
): Promise<{ success: boolean; error?: string }> {
  const user = await getSessionUser();
  if (!user) return { error: "Unauthorized", success: false };

  const message = await prisma.projectMessage.findUnique({
    where: { id: messageId },
    select: { authorId: true },
  });
  if (!message) return { error: "Message not found", success: false };

  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { role: true },
  });
  const isAdmin = dbUser?.role === "ADMIN";

  if (message.authorId !== user.id && !isAdmin) {
    return { error: "You can only delete your own messages", success: false };
  }

  await prisma.projectMessage.delete({ where: { id: messageId } });
  return { success: true };
}

export async function markChatAsRead(projectId: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) return;

  await prisma.projectMessageReadCursor.upsert({
    where: { userId_projectId: { userId: user.id, projectId } },
    create: { userId: user.id, projectId, lastReadAt: new Date() },
    update: { lastReadAt: new Date() },
  });
}

export async function getChatUnreadCount(projectId: string): Promise<number> {
  const user = await getSessionUser();
  if (!user) return 0;

  const cursor = await prisma.projectMessageReadCursor.findUnique({
    where: { userId_projectId: { userId: user.id, projectId } },
  });

  return prisma.projectMessage.count({
    where: {
      projectId,
      authorId: { not: user.id },
      createdAt: cursor ? { gt: cursor.lastReadAt } : undefined,
    },
  });
}

export async function getAllProjectsChatUnreadCounts(): Promise<
  { projectId: string; projectName: string; unreadCount: number }[]
> {
  const user = await getSessionUser();
  if (!user) return [];

  const projects = await prisma.project.findMany({
    where: {
      OR: [
        { ownerId: user.id },
        { members: { some: { id: user.id } } },
      ],
    },
    select: { id: true, name: true },
  });

  const cursors = await prisma.projectMessageReadCursor.findMany({
    where: { userId: user.id },
  });
  const cursorMap = new Map(cursors.map((c) => [c.projectId, c.lastReadAt]));

  const results = await Promise.all(
    projects.map(async (p) => {
      const lastRead = cursorMap.get(p.id);
      const count = await prisma.projectMessage.count({
        where: {
          projectId: p.id,
          authorId: { not: user.id },
          createdAt: lastRead ? { gt: lastRead } : undefined,
        },
      });
      return { projectId: p.id, projectName: p.name, unreadCount: count };
    })
  );

  return results.filter((r) => r.unreadCount > 0).sort((a, b) => b.unreadCount - a.unreadCount);
}
