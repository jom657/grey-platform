// Team and client notification email: what is queued, sent at once (mentions) or put in a digest.
// Our own code calls it; it is not a server action, so a browser can't (it checks no sign-in).
import prisma from "@/lib/prisma";
import { getPlatformBrand } from "@/lib/platform/brand";
import { sendEmail, getUnsubscribeUrl, getTaskUrl, getProjectUrl, getAppUrl } from "@/lib/email";
import {
  digestGroupsForUser,
  emailBrandForUser,
  emailContextForUser,
  queueAgencyWhere,
  taskAgencyWhere,
  type DigestGroup,
} from "@/lib/email-context";
import { EmailType, EmailStatus, EmailFrequency } from "@prisma/client";
import {
  TaskAssignedEmail,
  TaskDueSoonEmail,
  TaskOverdueEmail,
  CommentAddedEmail,
  MentionEmail,
  ProjectInvitationEmail,
  DailyDigestEmail,
  WeeklyDigestEmail,
  TaskCreatedEmail,
  TaskUpdatedEmail,
  ProjectUpdatedEmail,
  ClientRequestSubmittedEmail,
  ApprovalReviewRequestedEmail,
  ApprovalChangesRequestedEmail,
  type DigestTask,
  type WeeklyStats,
} from "@/lib/email-templates";
import { withEmailBrand } from "@/lib/email-templates/base-layout";
import { format, formatDistanceToNow, subDays, startOfWeek, endOfWeek } from "date-fns";
import {
  canReceiveNotification,
  type NotificationEvent,
  type NotificationContext,
} from "@/lib/notification-permissions";

interface QueueEmailData {
  taskId?: string;
  projectId?: string;
  metadata?: Record<string, unknown>;
}

interface QueueEmailWithRoleResult {
  success: boolean;
  queued?: boolean;
  sent?: boolean;
  skipped?: boolean;
  deduplicated?: boolean;
  reason?: string;
  error?: string;
}

interface EmailPreferences {
  enableEmail: boolean;
  emailFrequency: EmailFrequency;
  unsubscribeToken: string | null;
}

/**
 * Get user's email preferences
 */
export async function getUserEmailPreferences(userId: string): Promise<EmailPreferences | null> {
  const prefs = await prisma.userNotificationPreference.findUnique({
    where: { userId },
    select: {
      enableEmail: true,
      emailFrequency: true,
      unsubscribeToken: true,
    },
  });

  if (!prefs) {
    // Return defaults if no preferences exist. Default to the daily digest so
    // users aren't flooded with one email per task event — the only instant
    // emails are @-mentions (see queueEmail).
    return {
      enableEmail: true,
      emailFrequency: "DAILY_DIGEST",
      unsubscribeToken: null,
    };
  }

  return prefs;
}

/**
 * Ensure user has an unsubscribe token
 */
async function ensureUnsubscribeToken(userId: string): Promise<string> {
  const prefs = await prisma.userNotificationPreference.upsert({
    where: { userId },
    create: {
      userId,
      unsubscribeToken: crypto.randomUUID(),
    },
    update: {},
    select: { unsubscribeToken: true },
  });

  if (!prefs.unsubscribeToken) {
    const updated = await prisma.userNotificationPreference.update({
      where: { userId },
      data: { unsubscribeToken: crypto.randomUUID() },
      select: { unsubscribeToken: true },
    });
    return updated.unsubscribeToken!;
  }

  return prefs.unsubscribeToken;
}

/**
 * Generate email subject based on type
 */
function getEmailSubject(type: EmailType, metadata?: Record<string, unknown>): string {
  const taskTitle = metadata?.taskTitle as string;
  const projectName = metadata?.projectName as string;

  switch (type) {
    case "TASK_ASSIGNED":
      return `New task assigned: ${taskTitle || "Task"}`;
    case "TASK_DUE_SOON":
      return `Task due soon: ${taskTitle || "Task"}`;
    case "TASK_OVERDUE":
      return `Task overdue: ${taskTitle || "Task"}`;
    case "COMMENT_ADDED":
      return `New comment on: ${taskTitle || "Task"}`;
    case "MENTION":
      return taskTitle
        ? `You were mentioned in: ${taskTitle}`
        : `You were mentioned in: ${projectName ? `${projectName} chat` : "project chat"}`;
    case "PROJECT_INVITATION":
      return `You've been invited to: ${projectName || "a project"}`;
    case "DAILY_DIGEST":
      return `Your daily task digest - ${format(new Date(), "MMM d, yyyy")}`;
    case "WEEKLY_DIGEST":
      return `Your weekly task digest - Week of ${format(startOfWeek(new Date()), "MMM d")}`;
    case "TASK_CREATED":
      return `New task created: ${taskTitle || "Task"} in ${projectName || "project"}`;
    case "TASK_UPDATED":
      return `Task updated: ${taskTitle || "Task"}`;
    case "PROJECT_UPDATED":
      return `Project updated: ${projectName || "Project"}`;
    case "CLIENT_REQUEST_SUBMITTED": {
      const title = (metadata?.titlePreview as string) || "New request";
      return `[${projectName || "Project"}] New client request: ${title}`;
    }
    case "APPROVAL_REVIEW_REQUESTED": {
      const board = (metadata?.boardName as string) || "items";
      return `[${projectName || "Project"}] Ready for your review: ${board}`;
    }
    case "APPROVAL_CHANGES_REQUESTED": {
      const item = (metadata?.itemLabel as string) || "an item";
      return `[${projectName || "Project"}] Changes requested: ${item}`;
    }
    default:
      return `${getPlatformBrand().name} Notification`;
  }
}

/**
 * Queue an email for sending (either immediately or for digest)
 */
export async function queueEmail(
  userId: string,
  type: EmailType,
  data: QueueEmailData
): Promise<{ success: boolean; queued: boolean; sent: boolean; error?: string }> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true, role: true, isActive: true },
    });
    if (!user?.email) {
      return { success: false, queued: false, sent: false, error: "User email not found" };
    }
    // Nobody who is switched off gets email, and agency staff never get team email.
    if (!user.isActive || user.role === "AGENCY") return { success: true, queued: false, sent: false };

    // Get user preferences
    const prefs = await getUserEmailPreferences(userId);

    // Check if user has email enabled
    if (!prefs || !prefs.enableEmail || prefs.emailFrequency === "NONE") {
      return { success: true, queued: false, sent: false };
    }

    // Only @-mentions send instantly. Every other notification (task created /
    // updated / assigned, comments, due-soon, project updates, etc.) is always
    // batched into the daily digest so users aren't flooded — even if their
    // preference is INSTANT.
    const forceInstant = type === "MENTION";

    // Get metadata for subject generation
    let metadata = data.metadata || {};

    if (data.taskId) {
      const task = await prisma.task.findUnique({
        where: { id: data.taskId },
        select: {
          title: true,
          project: { select: { id: true, name: true } },
        },
      });
      if (task) {
        metadata = { ...metadata, taskTitle: task.title, projectName: task.project.name, projectId: task.project.id };
      }
    }

    if (data.projectId) {
      const project = await prisma.project.findUnique({
        where: { id: data.projectId },
        select: { name: true },
      });
      if (project) {
        metadata = { ...metadata, projectName: project.name };
      }
    }

    const subject = getEmailSubject(type, metadata);

    if (forceInstant) {
      // Send immediately (mentions only)
      const result = await sendEmailNow(userId, user.email, user.name || undefined, type, subject, data);
      return { success: result.success, queued: false, sent: result.success, error: result.error };
    } else {
      // Queue for the daily digest
      await prisma.emailQueue.create({
        data: {
          userId,
          type,
          subject,
          taskId: data.taskId,
          projectId: data.projectId,
          metadata: metadata as object,
          status: "PENDING",
        },
      });
      return { success: true, queued: true, sent: false };
    }
  } catch (error) {
    console.error("Failed to queue email:", error);
    return { success: false, queued: false, sent: false, error: "Failed to queue email" };
  }
}

/**
 * Queue an email with role-based filtering
 * Checks if the user's role allows receiving this type of notification
 */
export async function queueEmailWithRoleCheck(
  userId: string,
  type: EmailType,
  event: NotificationEvent,
  data: QueueEmailData,
  context?: NotificationContext
): Promise<QueueEmailWithRoleResult> {
  try {
    // Get user with their role
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, isActive: true },
    });

    if (!user || !user.isActive) {
      return { success: true, skipped: true, reason: "user_inactive" };
    }

    if (user.role === "AGENCY") {
      return { success: true, skipped: true, reason: "agency_user" };
    }

    // Check if user's role can receive this notification
    const canReceive = canReceiveNotification(event, user.role, context, userId);

    if (!canReceive) {
      return { success: true, skipped: true, reason: "role_filtered" };
    }

    // Check for duplicate emails within the last hour (deduplication)
    if (data.taskId) {
      const duplicate = await prisma.emailQueue.findFirst({
        where: {
          userId,
          type,
          taskId: data.taskId,
          createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
          status: { in: ["PENDING", "SENT"] },
        },
      });

      if (duplicate) {
        return { success: true, deduplicated: true, reason: "duplicate_within_hour" };
      }
    }

    // Cancelled-client lockdown: never email about tasks in a cancelled
    // client's project (reversible — resumes when the client is reactivated).
    if (data.taskId) {
      const t = await prisma.task.findUnique({
        where: { id: data.taskId },
        select: { project: { select: { clientAccount: { select: { status: true } } } } },
      });
      if (t?.project?.clientAccount?.status === "ARCHIVED") {
        return { success: true, skipped: true, reason: "client_cancelled" };
      }
    }

    // Proceed with normal email queueing
    const result = await queueEmail(userId, type, data);
    return {
      success: result.success,
      queued: result.queued,
      sent: result.sent,
      error: result.error,
    };
  } catch (error) {
    console.error("Failed to queue email with role check:", error);
    return { success: false, error: "Failed to queue email" };
  }
}

/**
 * Send an email immediately
 */
async function sendEmailNow(
  userId: string,
  userEmail: string,
  userName: string | undefined,
  type: EmailType,
  subject: string,
  data: QueueEmailData
): Promise<{ success: boolean; error?: string }> {
  try {
    const unsubscribeToken = await ensureUnsubscribeToken(userId);
    const unsubscribeUrl = getUnsubscribeUrl(unsubscribeToken);
    const metadata = data.metadata || {};

    let emailComponent: React.ReactElement;

    switch (type) {
      case "TASK_ASSIGNED": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            title: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task) throw new Error("Task not found");

        emailComponent = TaskAssignedEmail({
          recipientName: userName || "",
          taskTitle: task.title,
          projectName: task.project.name,
          assignerName: (metadata.assignerName as string) || "Someone",
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "TASK_DUE_SOON": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            title: true,
            dueDate: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task || !task.dueDate) throw new Error("Task or due date not found");

        emailComponent = TaskDueSoonEmail({
          recipientName: userName || "",
          taskTitle: task.title,
          projectName: task.project.name,
          dueDate: format(task.dueDate, "MMM d, yyyy 'at' h:mm a"),
          timeRemaining: formatDistanceToNow(task.dueDate, { addSuffix: true }),
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "TASK_OVERDUE": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            title: true,
            dueDate: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task || !task.dueDate) throw new Error("Task or due date not found");

        emailComponent = TaskOverdueEmail({
          recipientName: userName || "",
          taskTitle: task.title,
          projectName: task.project.name,
          dueDate: format(task.dueDate, "MMM d, yyyy 'at' h:mm a"),
          overdueBy: formatDistanceToNow(task.dueDate),
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "COMMENT_ADDED": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            title: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task) throw new Error("Task not found");

        emailComponent = CommentAddedEmail({
          recipientName: userName || "",
          commenterName: (metadata.commenterName as string) || "Someone",
          taskTitle: task.title,
          projectName: task.project.name,
          commentPreview: (metadata.commentPreview as string) || "",
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "MENTION": {
        // Chat mention: no taskId, uses projectId + metadata directly
        if (!data.taskId) {
          const project = data.projectId
            ? await prisma.project.findUnique({ where: { id: data.projectId }, select: { name: true } })
            : null;
          emailComponent = MentionEmail({
            recipientName: userName || "",
            mentionerName: (metadata.mentionerName as string) || "Someone",
            taskTitle: (metadata.contextTitle as string) || "project chat",
            projectName: project?.name || (metadata.projectName as string) || "Project",
            commentPreview: (metadata.commentPreview as string) || "",
            taskUrl: data.projectId ? getProjectUrl(data.projectId) : getAppUrl(),
            unsubscribeUrl,
          });
          break;
        }
        const task = await prisma.task.findUnique({
          where: { id: data.taskId },
          select: {
            id: true,
            title: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task) throw new Error("Task not found");

        emailComponent = MentionEmail({
          recipientName: userName || "",
          mentionerName: (metadata.mentionerName as string) || "Someone",
          taskTitle: task.title,
          projectName: task.project.name,
          commentPreview: (metadata.commentPreview as string) || "",
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "PROJECT_INVITATION": {
        const project = await prisma.project.findUnique({
          where: { id: data.projectId! },
          select: {
            id: true,
            name: true,
            description: true,
          },
        });
        if (!project) throw new Error("Project not found");

        emailComponent = ProjectInvitationEmail({
          recipientName: userName || "",
          inviterName: (metadata.inviterName as string) || "Someone",
          projectName: project.name,
          projectDescription: project.description || undefined,
          projectUrl: getProjectUrl(project.id),
          unsubscribeUrl,
        });
        break;
      }

      case "TASK_CREATED": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            title: true,
            description: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task) throw new Error("Task not found");

        emailComponent = TaskCreatedEmail({
          recipientName: userName || "",
          creatorName: (metadata.creatorName as string) || "Someone",
          taskTitle: task.title,
          taskDescription: task.description || undefined,
          projectName: task.project.name,
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "TASK_UPDATED": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            title: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task) throw new Error("Task not found");

        emailComponent = TaskUpdatedEmail({
          recipientName: userName || "",
          updaterName: (metadata.updaterName as string) || "Someone",
          taskTitle: task.title,
          projectName: task.project.name,
          changes: (metadata.changes as string[]) || [],
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "PROJECT_UPDATED": {
        const project = await prisma.project.findUnique({
          where: { id: data.projectId! },
          select: {
            id: true,
            name: true,
            description: true,
          },
        });
        if (!project) throw new Error("Project not found");

        emailComponent = ProjectUpdatedEmail({
          recipientName: userName || "",
          updaterName: (metadata.updaterName as string) || "Someone",
          projectName: project.name,
          changes: (metadata.changes as string[]) || [],
          projectUrl: getProjectUrl(project.id),
          unsubscribeUrl,
        });
        break;
      }

      case "CLIENT_REQUEST_SUBMITTED": {
        const task = await prisma.task.findUnique({
          where: { id: data.taskId! },
          select: {
            id: true,
            projectId: true,
            subprojectId: true,
            project: { select: { name: true } },
          },
        });
        if (!task) throw new Error("Task not found");

        emailComponent = ClientRequestSubmittedEmail({
          recipientName: userName || "",
          submitterName: (metadata.submitterName as string) || "Client",
          category: (metadata.category as string) || "OTHER",
          urgency: (metadata.urgency as string) || "MEDIUM",
          titlePreview: (metadata.titlePreview as string) || "New request",
          descriptionPreview: (metadata.descriptionPreview as string) || "",
          projectName: task.project.name,
          taskUrl: getTaskUrl(task.projectId, task.id, task.subprojectId),
          unsubscribeUrl,
        });
        break;
      }

      case "APPROVAL_REVIEW_REQUESTED": {
        emailComponent = ApprovalReviewRequestedEmail({
          recipientName: userName || "",
          boardName: (metadata.boardName as string) || "items",
          pendingCount: (metadata.pendingCount as number) || 0,
          projectName: (metadata.projectName as string) || "Project",
          reviewUrl: getProjectUrl(data.projectId!) + "?tab=approvals",
          unsubscribeUrl,
        });
        break;
      }

      case "APPROVAL_CHANGES_REQUESTED": {
        emailComponent = ApprovalChangesRequestedEmail({
          recipientName: userName || "",
          boardName: (metadata.boardName as string) || "a board",
          itemLabel: (metadata.itemLabel as string) || "an item",
          reason: (metadata.reason as string) || "",
          deciderName: (metadata.deciderName as string) || "Client",
          boardUrl: getProjectUrl(data.projectId!) + "?tab=approvals",
          unsubscribeUrl,
        });
        break;
      }

      default:
        throw new Error(`Unsupported email type: ${type}`);
    }

    // Team members get team email; a CLIENT user's goes as the agency of the
    // project it is about (the task's project when only a task is given), in
    // that agency's brand (E2).
    const aboutProjectId =
      data.projectId ??
      (data.taskId
        ? (await prisma.task.findUnique({ where: { id: data.taskId }, select: { projectId: true } }))?.projectId
        : null);
    const context = await emailContextForUser(userId, aboutProjectId);
    const result = await sendEmail({
      to: userEmail,
      subject,
      react: withEmailBrand(emailComponent, await emailBrandForUser(context)),
      context,
    });

    return result;
  } catch (error) {
    console.error("Failed to send email:", error);
    return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
}

/**
 * Process pending emails in the queue (for retry or batch sending)
 */
export async function processEmailQueue(): Promise<{ processed: number; success: number; failed: number }> {
  const pendingEmails = await prisma.emailQueue.findMany({
    where: {
      status: "PENDING",
      attempts: { lt: 3 },
      user: { isActive: true },
    },
    include: {
      user: { select: { email: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  let success = 0;
  let failed = 0;

  for (const email of pendingEmails) {
    try {
      // Update attempt count
      await prisma.emailQueue.update({
        where: { id: email.id },
        data: { attempts: { increment: 1 } },
      });

      const result = await sendEmailNow(
        email.userId,
        email.user.email,
        email.user.name || undefined,
        email.type,
        email.subject,
        {
          taskId: email.taskId || undefined,
          projectId: email.projectId || undefined,
          metadata: email.metadata as Record<string, unknown> | undefined,
        }
      );

      if (result.success) {
        await prisma.emailQueue.update({
          where: { id: email.id },
          data: { status: "SENT", sentAt: new Date() },
        });
        success++;
      } else {
        await prisma.emailQueue.update({
          where: { id: email.id },
          data: {
            status: email.attempts >= 2 ? "FAILED" : "PENDING",
            error: result.error,
          },
        });
        if (email.attempts >= 2) failed++;
      }
    } catch (error) {
      await prisma.emailQueue.update({
        where: { id: email.id },
        data: {
          status: email.attempts >= 2 ? "FAILED" : "PENDING",
          error: error instanceof Error ? error.message : "Unknown error",
        },
      });
      if (email.attempts >= 2) failed++;
    }
  }

  return { processed: pendingEmails.length, success, failed };
}

/**
 * Send daily digest emails
 */
export async function sendDailyDigests(): Promise<{ sent: number; errors: number }> {
  // Recipients are active users whose effective frequency is the daily digest.
  // A user with NO preference row defaults to DAILY_DIGEST (see
  // getUserEmailPreferences), so we include missing rows too. INSTANT-preference
  // users are also included because non-mention emails are no longer sent
  // instantly — the daily digest is now their only batched delivery channel
  // (weekly stays on its own track; NONE / disabled are excluded).
  const recipients = await prisma.user.findMany({
    where: {
      isActive: true,
      // Agency staff (portal users) never get team digests.
      role: { not: "AGENCY" },
      OR: [
        { notificationPreference: { is: null } },
        {
          notificationPreference: {
            enableEmail: true,
            emailFrequency: { in: ["DAILY_DIGEST", "INSTANT"] },
          },
        },
      ],
    },
    select: {
      id: true,
      email: true,
      name: true,
      notificationPreference: { select: { unsubscribeToken: true } },
    },
  });

  // Normalize to the shape the digest loop below expects.
  const users = recipients.map((u) => ({
    userId: u.id,
    unsubscribeToken: u.notificationPreference?.unsubscribeToken ?? null,
    user: { id: u.id, email: u.email, name: u.name },
  }));

  const now = new Date();
  const in48Hours = new Date(now.getTime() + 48 * 60 * 60 * 1000);

  let sent = 0;
  let errors = 0;

  for (const prefs of users) {
    // A CLIENT user gets one digest per agency they are a client of, each in
    // that agency's name and about that agency's projects only (E2). Everyone
    // else gets one team digest.
    let groups: DigestGroup[];
    try {
      groups = await digestGroupsForUser(prefs.userId);
    } catch (error) {
      console.error(`Failed to load digest groups for user ${prefs.userId}:`, error);
      errors++;
      continue;
    }
    for (const group of groups) {
    try {
      // ── Queued reactive emails (comments, mentions, assignments) ──────────
      const pendingEmails = await prisma.emailQueue.findMany({
        where: {
          userId: prefs.userId,
          status: "PENDING",
          type: { notIn: ["DAILY_DIGEST", "WEEKLY_DIGEST"] },
          ...queueAgencyWhere(group.agencyId, group.includeUnscoped),
        },
        include: {
          task: { select: { id: true, title: true, subprojectId: true, project: { select: { id: true, name: true } } } },
        },
        orderBy: { createdAt: "desc" },
      });

      // ── Proactive: overdue tasks assigned to this user ────────────────────
      const overdueTasks = await prisma.task.findMany({
        where: {
          assignees: { some: { id: prefs.userId } },
          dueDate: { lt: now },
          // Cancelled-client lockdown: exclude tasks in cancelled clients' projects.
          NOT: { project: { clientAccount: { status: "ARCHIVED" } } },
          ...taskAgencyWhere(group.agencyId),
        },
        select: {
          id: true,
          title: true,
          projectId: true,
          subprojectId: true,
          project: { select: { name: true } },
        },
      });

      // ── Proactive: tasks due within 48 hours ──────────────────────────────
      const dueSoonTasks = await prisma.task.findMany({
        where: {
          assignees: { some: { id: prefs.userId } },
          dueDate: { gte: now, lte: in48Hours },
          // Cancelled-client lockdown: exclude tasks in cancelled clients' projects.
          NOT: { project: { clientAccount: { status: "ARCHIVED" } } },
          ...taskAgencyWhere(group.agencyId),
        },
        select: {
          id: true,
          title: true,
          projectId: true,
          subprojectId: true,
          project: { select: { name: true } },
        },
      });

      // Deduplicate overdue/due-soon against already-queued emails
      const queuedTaskIds = new Set(pendingEmails.map((e) => e.taskId).filter(Boolean));

      const overdueDigestTasks: DigestTask[] = overdueTasks
        .filter((t) => !queuedTaskIds.has(t.id))
        .map((t) => ({
          id: `overdue-${t.id}`,
          title: t.title,
          projectName: t.project.name,
          type: "overdue" as const,
          url: getTaskUrl(t.projectId, t.id, t.subprojectId),
        }));

      const dueSoonDigestTasks: DigestTask[] = dueSoonTasks
        .filter((t) => !queuedTaskIds.has(t.id))
        .map((t) => ({
          id: `due-soon-${t.id}`,
          title: t.title,
          projectName: t.project.name,
          type: "due_soon" as const,
          url: getTaskUrl(t.projectId, t.id, t.subprojectId),
        }));

      // Build digest from queued emails
      const queuedDigestTasks: DigestTask[] = pendingEmails.map((email) => ({
        id: email.id,
        title: email.task?.title || "Unknown task",
        projectName: email.task?.project.name || "Unknown project",
        type: mapEmailTypeToDigestType(email.type),
        url: email.taskId && email.task
          ? getTaskUrl(
              (email.metadata as Record<string, unknown>)?.projectId as string || email.task.project.id || "",
              email.taskId,
              email.task.subprojectId
            )
          : getAppUrl(),
      }));

      const digestTasks: DigestTask[] = [
        ...overdueDigestTasks,
        ...dueSoonDigestTasks,
        ...queuedDigestTasks,
      ];

      // Skip users with nothing to report
      if (digestTasks.length === 0) continue;

      const unsubscribeUrl = prefs.unsubscribeToken
        ? getUnsubscribeUrl(prefs.unsubscribeToken)
        : getAppUrl();

      const emailComponent = DailyDigestEmail({
        recipientName: prefs.user.name || "",
        date: format(now, "EEEE, MMMM d, yyyy"),
        tasks: digestTasks,
        unsubscribeUrl,
      });

      const result = await sendEmail({
        to: prefs.user.email,
        subject: `Your daily task digest - ${format(now, "MMM d, yyyy")}`,
        react: withEmailBrand(emailComponent, group.brand),
        context: group.context,
      });

      if (result.success) {
        // Mark queued emails as sent
        if (pendingEmails.length > 0) {
          await prisma.emailQueue.updateMany({
            where: { id: { in: pendingEmails.map((e) => e.id) } },
            data: { status: "SENT", sentAt: now },
          });
        }
        sent++;
      } else {
        errors++;
      }
    } catch (error) {
      console.error(`Failed to send daily digest for user ${prefs.userId}:`, error);
      errors++;
    }
    }
  }

  return { sent, errors };
}

/**
 * Send weekly digest emails
 */
export async function sendWeeklyDigests(): Promise<{ sent: number; errors: number }> {
  // Find users with weekly digest preference
  const users = await prisma.userNotificationPreference.findMany({
    where: {
      enableEmail: true,
      emailFrequency: "WEEKLY_DIGEST",
      // Agency staff (portal users) never get team digests.
      user: { isActive: true, role: { not: "AGENCY" } },
    },
    include: {
      user: { select: { id: true, email: true, name: true } },
    },
  });

  let sent = 0;
  let errors = 0;

  const weekStart = startOfWeek(new Date());
  const weekEnd = endOfWeek(new Date());
  const lastWeekStart = subDays(weekStart, 7);

  for (const prefs of users) {
    // Split per agency for CLIENT users, like the daily digest (E2).
    let groups: DigestGroup[];
    try {
      groups = await digestGroupsForUser(prefs.userId);
    } catch (error) {
      console.error(`Failed to load digest groups for user ${prefs.userId}:`, error);
      errors++;
      continue;
    }
    for (const group of groups) {
    try {
      // Get stats for the week
      const tasksCompleted = await prisma.task.count({
        where: {
          assignees: { some: { id: prefs.userId } },
          completedAt: { gte: lastWeekStart, lt: weekStart },
          ...taskAgencyWhere(group.agencyId),
        },
      });

      const tasksAssigned = await prisma.task.count({
        where: {
          assignees: { some: { id: prefs.userId } },
          createdAt: { gte: lastWeekStart, lt: weekStart },
          ...taskAgencyWhere(group.agencyId),
        },
      });

      const commentsReceived = await prisma.emailQueue.count({
        where: {
          userId: prefs.userId,
          type: { in: ["COMMENT_ADDED", "MENTION"] },
          createdAt: { gte: lastWeekStart, lt: weekStart },
          ...queueAgencyWhere(group.agencyId, group.includeUnscoped),
        },
      });

      // Get upcoming tasks
      const upcomingTasks = await prisma.task.findMany({
        where: {
          assignees: { some: { id: prefs.userId } },
          dueDate: { gte: new Date(), lte: weekEnd },
          // Cancelled-client lockdown: exclude tasks in cancelled clients' projects.
          NOT: { project: { clientAccount: { status: "ARCHIVED" } } },
          ...taskAgencyWhere(group.agencyId),
        },
        select: {
          id: true,
          title: true,
          projectId: true,
          subprojectId: true,
          project: { select: { name: true } },
        },
        orderBy: { dueDate: "asc" },
        take: 10,
      });

      // Get overdue tasks
      const overdueTasks = await prisma.task.findMany({
        where: {
          assignees: { some: { id: prefs.userId } },
          dueDate: { lt: new Date() },
          completedAt: null,
          // Cancelled-client lockdown: exclude tasks in cancelled clients' projects.
          NOT: { project: { clientAccount: { status: "ARCHIVED" } } },
          ...taskAgencyWhere(group.agencyId),
        },
        select: {
          id: true,
          title: true,
          projectId: true,
          subprojectId: true,
          project: { select: { name: true } },
        },
        orderBy: { dueDate: "asc" },
        take: 10,
      });

      const stats: WeeklyStats = {
        tasksCompleted,
        tasksAssigned,
        commentsReceived,
        overdueCount: overdueTasks.length,
      };

      const unsubscribeUrl = prefs.unsubscribeToken
        ? getUnsubscribeUrl(prefs.unsubscribeToken)
        : getAppUrl();

      const emailComponent = WeeklyDigestEmail({
        recipientName: prefs.user.name || "",
        weekRange: `${format(weekStart, "MMM d")} - ${format(weekEnd, "MMM d, yyyy")}`,
        stats,
        upcomingTasks: upcomingTasks.map((t) => ({
          id: t.id,
          title: t.title,
          projectName: t.project.name,
          type: "due_soon" as const,
          url: getTaskUrl(t.projectId, t.id, t.subprojectId),
        })),
        overdueTasks: overdueTasks.map((t) => ({
          id: t.id,
          title: t.title,
          projectName: t.project.name,
          type: "overdue" as const,
          url: getTaskUrl(t.projectId, t.id, t.subprojectId),
        })),
        unsubscribeUrl,
      });

      const result = await sendEmail({
        to: prefs.user.email,
        subject: `Your weekly task digest - Week of ${format(weekStart, "MMM d")}`,
        react: withEmailBrand(emailComponent, group.brand),
        context: group.context,
      });

      if (result.success) {
        // Mark pending emails from this week as sent
        await prisma.emailQueue.updateMany({
          where: {
            userId: prefs.userId,
            status: "PENDING",
            type: { notIn: ["DAILY_DIGEST", "WEEKLY_DIGEST"] },
            ...queueAgencyWhere(group.agencyId, group.includeUnscoped),
          },
          data: { status: "SENT", sentAt: new Date() },
        });
        sent++;
      } else {
        errors++;
      }
    } catch (error) {
      console.error(`Failed to send weekly digest for user ${prefs.userId}:`, error);
      errors++;
    }
    }
  }

  return { sent, errors };
}

function mapEmailTypeToDigestType(type: EmailType): DigestTask["type"] {
  switch (type) {
    case "TASK_ASSIGNED":
      return "assigned";
    case "TASK_DUE_SOON":
      return "due_soon";
    case "TASK_OVERDUE":
      return "overdue";
    case "COMMENT_ADDED":
      return "comment";
    case "MENTION":
      return "mention";
    case "CLIENT_REQUEST_SUBMITTED":
      // Client requests show up in the digest under the new-tasks bucket.
      // A dedicated section would mean adding to DigestTask["type"] +
      // updating the daily-digest template — deferred from v1.
      return "assigned";
    case "APPROVAL_REVIEW_REQUESTED":
    case "APPROVAL_CHANGES_REQUESTED":
      // Approval emails fold into the generic updates bucket in digests; a
      // dedicated section is deferred (mirrors CLIENT_REQUEST_SUBMITTED).
      return "assigned";
    default:
      return "assigned";
  }
}

/**
 * Unsubscribe a user from email notifications
 */
export async function unsubscribeByToken(
  token: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const prefs = await prisma.userNotificationPreference.findUnique({
      where: { unsubscribeToken: token },
    });

    if (!prefs) {
      return { success: false, error: "Invalid unsubscribe token" };
    }

    await prisma.userNotificationPreference.update({
      where: { id: prefs.id },
      data: { enableEmail: false },
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to unsubscribe:", error);
    return { success: false, error: "Failed to unsubscribe" };
  }
}
