import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { NotificationType } from "@prisma/client";
import { queueEmailWithRoleCheck } from "@/actions/email";
import {
  getManagersForProject,
  getAdmins,
} from "@/lib/notification-permissions";

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;
  const now = new Date();

  try {
    // Get user preferences
    const preferences = await prisma.userNotificationPreference.findUnique({
      where: { userId },
    });

    const enableOverdueReminders = preferences?.enableOverdueReminders ?? true;

    // Find pending reminders that should trigger
    const dueReminders = await prisma.reminder.findMany({
      where: {
        userId,
        status: "PENDING",
        triggerAt: { lte: now },
      },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            dueDate: true,
            projectId: true,
            assignees: { select: { id: true } },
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

    const createdNotifications = [];

    // Process each due reminder
    for (const reminder of dueReminders) {
      if (!reminder.task) continue;

      // Check if a similar notification already exists recently (within 1 hour)
      const existingNotification = await prisma.notification.findFirst({
        where: {
          userId,
          taskId: reminder.taskId,
          type: "DUE_SOON",
          createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) },
        },
      });

      if (!existingNotification) {
        // Determine the threshold label based on reminder type
        const thresholdLabel = getThresholdLabel(reminder.type);

        const notification = await prisma.notification.create({
          data: {
            userId,
            taskId: reminder.taskId,
            type: "DUE_SOON" as NotificationType,
            title: "Task Due Soon",
            message: `"${reminder.task.title}" is due ${thresholdLabel}`,
          },
          include: {
            task: {
              select: {
                id: true,
                title: true,
                projectId: true,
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

        createdNotifications.push(notification);

        // Queue email notification for due soon with role check
        // Assignee always gets notified
        await queueEmailWithRoleCheck(
          userId,
          "TASK_DUE_SOON",
          "DEADLINE_APPROACHING",
          { taskId: reminder.taskId },
          { isAssignee: reminder.task.assignees.some((a) => a.id === userId) }
        );

        // Also notify managers about approaching deadlines
        const managers = await getManagersForProject(reminder.task.projectId);
        for (const manager of managers) {
          if (manager.id !== userId) {
            await queueEmailWithRoleCheck(
              manager.id,
              "TASK_DUE_SOON",
              "DEADLINE_APPROACHING",
              { taskId: reminder.taskId },
              { isAssignee: false }
            );
          }
        }
      }

      // Mark reminder as fired
      await prisma.reminder.update({
        where: { id: reminder.id },
        data: {
          status: "FIRED",
          firedAt: now,
        },
      });

      // Handle recurring reminders
      if (reminder.isRecurring && reminder.recurPattern) {
        const nextTrigger = calculateNextTrigger(reminder.triggerAt, reminder.recurPattern);
        if (nextTrigger) {
          await prisma.reminder.create({
            data: {
              userId: reminder.userId,
              taskId: reminder.taskId,
              type: "RECURRING",
              triggerAt: nextTrigger,
              isRecurring: true,
              recurPattern: reminder.recurPattern,
            },
          });
        }
      }
    }

    // Check for overdue tasks
    if (enableOverdueReminders) {
      const overdueTasks = await prisma.task.findMany({
        where: {
          OR: [
            { assignees: { some: { id: userId } } },
            { creatorId: userId },
          ],
          dueDate: { lt: now },
          column: {
            name: { not: "Done" },
          },
        },
        select: {
          id: true,
          title: true,
          dueDate: true,
          projectId: true,
          assignees: { select: { id: true } },
          project: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });

      for (const task of overdueTasks) {
        // Check if overdue notification was already sent today
        const todayStart = new Date(now);
        todayStart.setHours(0, 0, 0, 0);

        const existingOverdueNotification = await prisma.notification.findFirst({
          where: {
            userId,
            taskId: task.id,
            type: "OVERDUE",
            createdAt: { gte: todayStart },
          },
        });

        if (!existingOverdueNotification) {
          const notification = await prisma.notification.create({
            data: {
              userId,
              taskId: task.id,
              type: "OVERDUE" as NotificationType,
              title: "Task Overdue",
              message: `"${task.title}" is overdue`,
            },
            include: {
              task: {
                select: {
                  id: true,
                  title: true,
                  projectId: true,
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

          createdNotifications.push(notification);

          // Queue email notification for overdue with role check
          await queueEmailWithRoleCheck(
            userId,
            "TASK_OVERDUE",
            "DEADLINE_OVERDUE",
            { taskId: task.id },
            { isAssignee: task.assignees.some((a) => a.id === userId) }
          );

          // Notify managers about overdue tasks
          const managers = await getManagersForProject(task.projectId);
          for (const manager of managers) {
            if (manager.id !== userId) {
              await queueEmailWithRoleCheck(
                manager.id,
                "TASK_OVERDUE",
                "DEADLINE_OVERDUE",
                { taskId: task.id },
                { isAssignee: false }
              );
            }
          }

          // Escalate overdue tasks to admins
          const admins = await getAdmins();
          for (const admin of admins) {
            // Don't double-notify if admin is also the user or a manager
            const alreadyNotified = admin.id === userId || managers.some((m) => m.id === admin.id);
            if (!alreadyNotified) {
              await queueEmailWithRoleCheck(
                admin.id,
                "TASK_OVERDUE",
                "DEADLINE_OVERDUE",
                { taskId: task.id },
                { isAssignee: false }
              );
            }
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      notifications: createdNotifications,
      count: createdNotifications.length,
    });
  } catch (error) {
    console.error("Error checking notifications:", error);
    return NextResponse.json(
      { error: "Failed to check notifications" },
      { status: 500 }
    );
  }
}

function calculateNextTrigger(currentTrigger: Date, pattern: string): Date | null {
  const next = new Date(currentTrigger);

  switch (pattern) {
    case "daily":
      next.setDate(next.getDate() + 1);
      break;
    case "weekly":
      next.setDate(next.getDate() + 7);
      break;
    case "monthly":
      next.setMonth(next.getMonth() + 1);
      break;
    default:
      return null;
  }

  return next;
}

function getThresholdLabel(reminderType: string): string {
  switch (reminderType) {
    case "BEFORE_1_WEEK":
      return "in 1 week";
    case "BEFORE_3_DAYS":
      return "in 3 days";
    case "BEFORE_1_DAY":
      return "tomorrow";
    case "BEFORE_1_HOUR":
      return "in 1 hour";
    case "BEFORE_5_MINUTES":
      return "in 5 minutes";
    default:
      return "soon";
  }
}

export async function GET() {
  return POST();
}
