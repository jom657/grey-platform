"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { NotificationWithTask } from "@/types/notifications";
import { NotificationType } from "@prisma/client";
import {
  filterRecipientsByRole,
  type NotificationEvent,
  type NotificationContext,
} from "@/lib/notification-permissions";
import { isAgencyUser, withoutAgencyUsers } from "@/lib/notifications/team-recipients";

export async function getNotifications(): Promise<NotificationWithTask[]> {
  const session = await auth();
  if (!session?.user) {
    return [];
  }

  const notifications = await prisma.notification.findMany({
    where: {
      userId: session.user.id,
      isDismissed: false,
      OR: [
        { snoozedUntil: null },
        { snoozedUntil: { lte: new Date() } },
      ],
    },
    include: {
      task: {
        select: {
          id: true,
          title: true,
          projectId: true,
          subprojectId: true,
          project: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return notifications as NotificationWithTask[];
}

export async function getUnreadCount(): Promise<number> {
  const session = await auth();
  if (!session?.user) {
    return 0;
  }

  const count = await prisma.notification.count({
    where: {
      userId: session.user.id,
      isRead: false,
      isDismissed: false,
      OR: [
        { snoozedUntil: null },
        { snoozedUntil: { lte: new Date() } },
      ],
    },
  });

  return count;
}

export async function markAsRead(notificationId: string): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    await prisma.notification.update({
      where: {
        id: notificationId,
        userId: session.user.id,
      },
      data: { isRead: true },
    });

    return { success: true };
  } catch {
    return { success: false, error: "Failed to mark notification as read" };
  }
}

export async function markAllAsRead(): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    await prisma.notification.updateMany({
      where: {
        userId: session.user.id,
        isRead: false,
      },
      data: { isRead: true },
    });

    return { success: true };
  } catch {
    return { success: false, error: "Failed to mark all notifications as read" };
  }
}

export async function dismissNotification(notificationId: string): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    await prisma.notification.update({
      where: {
        id: notificationId,
        userId: session.user.id,
      },
      data: { isDismissed: true },
    });

    return { success: true };
  } catch {
    return { success: false, error: "Failed to dismiss notification" };
  }
}

export async function snoozeNotification(
  notificationId: string,
  minutes: number
): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const snoozedUntil = new Date(Date.now() + minutes * 60 * 1000);

    await prisma.notification.update({
      where: {
        id: notificationId,
        userId: session.user.id,
      },
      data: { snoozedUntil },
    });

    return { success: true };
  } catch {
    return { success: false, error: "Failed to snooze notification" };
  }
}

export async function createNotification(
  userId: string,
  taskId: string | null,
  type: "DUE_SOON" | "OVERDUE" | "RECURRING" | "CUSTOM",
  title: string,
  message: string
): Promise<{ success: boolean; notification?: NotificationWithTask; error?: string }> {
  try {
    // Agency staff share the task tables but never get team notifications.
    if (await isAgencyUser(userId)) return { success: true };
    const notification = await prisma.notification.create({
      data: {
        userId,
        taskId,
        type,
        title,
        message,
      },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            projectId: true,
            subprojectId: true,
            project: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    return { success: true, notification: notification as NotificationWithTask };
  } catch {
    return { success: false, error: "Failed to create notification" };
  }
}

export async function sendTestNotification(): Promise<{ success: boolean; notification?: NotificationWithTask; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const notification = await prisma.notification.create({
      data: {
        userId: session.user.id,
        taskId: null,
        type: "CUSTOM",
        title: "Test Notification",
        message: "This is a test notification to verify the system is working!",
      },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            projectId: true,
            subprojectId: true,
            project: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    return { success: true, notification: notification as NotificationWithTask };
  } catch {
    return { success: false, error: "Failed to send test notification" };
  }
}

export async function createMentionNotifications(
  taskId: string,
  mentionedUserIds: string[]
): Promise<{ success: boolean; count: number; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, count: 0, error: "Unauthorized" };
  }

  try {
    // Get task details for the notification message
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        projectId: true,
      },
    });

    if (!task) {
      return { success: false, count: 0, error: "Task not found" };
    }

    // Filter out the current user from mentions (don't notify yourself)
    const usersToNotify = await withoutAgencyUsers(
      mentionedUserIds.filter((userId) => userId !== session.user.id)
    );

    if (usersToNotify.length === 0) {
      return { success: true, count: 0 };
    }

    // Get the current user's name for the notification
    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });

    const mentionerName = currentUser?.name || currentUser?.email || "Someone";

    // Create notifications for all mentioned users
    const notifications = await prisma.notification.createMany({
      data: usersToNotify.map((userId) => ({
        userId,
        taskId: task.id,
        type: "MENTION" as const,
        title: "You were mentioned",
        message: `${mentionerName} mentioned you in a comment on "${task.title}"`,
      })),
    });

    return { success: true, count: notifications.count };
  } catch (error) {
    console.error("Failed to create mention notifications:", error);
    return { success: false, count: 0, error: "Failed to create mention notifications" };
  }
}

/**
 * Create role-filtered mention notifications
 * Used when mentions have already been filtered by role
 */
export async function createRoleFilteredMentionNotifications(
  taskId: string,
  filteredUserIds: string[]
): Promise<{ success: boolean; count: number; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, count: 0, error: "Unauthorized" };
  }

  try {
    // Get task details for the notification message
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        projectId: true,
      },
    });

    if (!task) {
      return { success: false, count: 0, error: "Task not found" };
    }

    const recipients = await withoutAgencyUsers(filteredUserIds);
    if (recipients.length === 0) {
      return { success: true, count: 0 };
    }

    // Get the current user's name for the notification
    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });

    const mentionerName = currentUser?.name || currentUser?.email || "Someone";

    // Create notifications for all filtered users
    const notifications = await prisma.notification.createMany({
      data: recipients.map((userId) => ({
        userId,
        taskId: task.id,
        type: "MENTION" as const,
        title: "You were mentioned",
        message: `${mentionerName} mentioned you in a comment on "${task.title}"`,
      })),
    });

    return { success: true, count: notifications.count };
  } catch (error) {
    console.error("Failed to create role-filtered mention notifications:", error);
    return { success: false, count: 0, error: "Failed to create mention notifications" };
  }
}

/**
 * Create a role-filtered notification for multiple users
 * Filters recipients based on their role and the notification event
 */
export async function createRoleFilteredNotification(
  event: NotificationEvent,
  userIds: string[],
  taskId: string | null,
  type: NotificationType,
  title: string,
  message: string,
  context?: NotificationContext
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    // Filter users based on their role
    const filteredIds = await withoutAgencyUsers(await filterRecipientsByRole(event, userIds, context));

    if (filteredIds.length === 0) {
      return { success: true, count: 0 };
    }

    // Create notifications for filtered users
    const notifications = await prisma.notification.createMany({
      data: filteredIds.map((userId) => ({
        userId,
        taskId,
        type,
        title,
        message,
      })),
    });

    return { success: true, count: notifications.count };
  } catch (error) {
    console.error("Failed to create role-filtered notifications:", error);
    return { success: false, count: 0, error: "Failed to create notifications" };
  }
}
