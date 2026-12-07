"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { ReminderType } from "@prisma/client";
import {
  ReminderWithTask,
  UserNotificationPreferenceType,
  REMINDER_OPTIONS,
} from "@/types/notifications";

export async function createReminder(
  taskId: string,
  type: ReminderType,
  triggerAt: Date,
  isRecurring: boolean = false,
  recurPattern?: string
): Promise<{ success: boolean; reminder?: ReminderWithTask; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }
  // Defensive: agency staff have no reminders (auth() already returns null for them).
  if (session.user.role === "AGENCY") {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const reminder = await prisma.reminder.create({
      data: {
        taskId,
        userId: session.user.id,
        type,
        triggerAt,
        isRecurring,
        recurPattern,
      },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            dueDate: true,
          },
        },
      },
    });

    return { success: true, reminder: reminder as ReminderWithTask };
  } catch {
    return { success: false, error: "Failed to create reminder" };
  }
}

export async function deleteReminder(
  reminderId: string
): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    await prisma.reminder.delete({
      where: {
        id: reminderId,
        userId: session.user.id,
      },
    });

    return { success: true };
  } catch {
    return { success: false, error: "Failed to delete reminder" };
  }
}

export async function getTaskReminders(taskId: string): Promise<ReminderWithTask[]> {
  const session = await auth();
  if (!session?.user) {
    return [];
  }

  const reminders = await prisma.reminder.findMany({
    where: {
      taskId,
      userId: session.user.id,
      status: { in: ["PENDING", "SNOOZED"] },
    },
    include: {
      task: {
        select: {
          id: true,
          title: true,
          dueDate: true,
        },
      },
    },
    orderBy: { triggerAt: "asc" },
  });

  return reminders as ReminderWithTask[];
}

export async function syncTaskReminders(
  taskId: string,
  dueDate: Date | null
): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    // Cancel all existing pending reminders for this task
    await prisma.reminder.updateMany({
      where: {
        taskId,
        userId: session.user.id,
        status: "PENDING",
      },
      data: { status: "CANCELLED" },
    });

    // If no due date, we're done
    if (!dueDate) {
      return { success: true };
    }

    // Get user preferences for default reminders
    const preferences = await getUserPreferences();
    const defaultMinutes = preferences?.defaultReminderMinutes || [1440, 60]; // 1 day, 1 hour

    // Create reminders based on user preferences
    const now = new Date();
    const remindersToCreate = [];

    for (const minutes of defaultMinutes) {
      const triggerAt = new Date(dueDate.getTime() - minutes * 60 * 1000);

      // Only create reminder if trigger time is in the future
      if (triggerAt > now) {
        const reminderOption = REMINDER_OPTIONS.find((opt) => opt.minutes === minutes);
        const type: ReminderType = reminderOption?.value as ReminderType || "CUSTOM";

        remindersToCreate.push({
          taskId,
          userId: session.user.id,
          type,
          triggerAt,
          status: "PENDING" as const,
        });
      }
    }

    if (remindersToCreate.length > 0) {
      await prisma.reminder.createMany({
        data: remindersToCreate,
      });
    }

    return { success: true };
  } catch {
    return { success: false, error: "Failed to sync reminders" };
  }
}

export async function getUserPreferences(): Promise<UserNotificationPreferenceType | null> {
  const session = await auth();
  if (!session?.user) {
    return null;
  }

  const preferences = await prisma.userNotificationPreference.findUnique({
    where: { userId: session.user.id },
  });

  return preferences as UserNotificationPreferenceType | null;
}

export async function updateUserPreferences(
  data: Partial<{
    enableInApp: boolean;
    enableBrowserPush: boolean;
    enableEmail: boolean;
    emailFrequency: "INSTANT" | "DAILY_DIGEST" | "WEEKLY_DIGEST" | "NONE";
    defaultReminderMinutes: number[];
    enableOverdueReminders: boolean;
  }>
): Promise<{ success: boolean; preferences?: UserNotificationPreferenceType; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const preferences = await prisma.userNotificationPreference.upsert({
      where: { userId: session.user.id },
      create: {
        userId: session.user.id,
        unsubscribeToken: crypto.randomUUID(),
        ...data,
      },
      update: data,
    });

    return { success: true, preferences: preferences as UserNotificationPreferenceType };
  } catch {
    return { success: false, error: "Failed to update preferences" };
  }
}

export async function cancelReminder(
  reminderId: string
): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    await prisma.reminder.update({
      where: {
        id: reminderId,
        userId: session.user.id,
      },
      data: { status: "CANCELLED" },
    });

    return { success: true };
  } catch {
    return { success: false, error: "Failed to cancel reminder" };
  }
}

export async function createCustomReminder(
  taskId: string,
  triggerAt: Date
): Promise<{ success: boolean; reminder?: ReminderWithTask; error?: string }> {
  return createReminder(taskId, "CUSTOM", triggerAt);
}

export async function updateReminder(
  reminderId: string,
  data: {
    type?: ReminderType;
    triggerAt?: Date;
  }
): Promise<{ success: boolean; reminder?: ReminderWithTask; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const reminder = await prisma.reminder.update({
      where: {
        id: reminderId,
        userId: session.user.id,
      },
      data,
      include: {
        task: {
          select: {
            id: true,
            title: true,
            dueDate: true,
          },
        },
      },
    });

    return { success: true, reminder: reminder as ReminderWithTask };
  } catch {
    return { success: false, error: "Failed to update reminder" };
  }
}
