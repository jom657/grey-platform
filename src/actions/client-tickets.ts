"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { withoutAgencyUsers } from "@/lib/notifications/team-recipients";
import { Priority, EmailType } from "@prisma/client";
import { ensureClientRequestsSubproject } from "@/lib/client-tickets/ensure-subproject";
import { requireClientTicketAccess, canModifyClientTicket } from "@/lib/role-guards";
import { queueEmailWithRoleCheck } from "@/lib/notifications/email-queue";
import { logActivity, ActivityTypes } from "@/lib/activity";

const CATEGORY_VALUES = ["FEATURE", "BUG", "CONTENT", "SEO_CONCERN", "OTHER"] as const;
export type RequestCategory = (typeof CATEGORY_VALUES)[number];

const URGENCY_VALUES = ["LOW", "MEDIUM", "HIGH"] as const;
type Urgency = (typeof URGENCY_VALUES)[number];

const submitSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120, "Title is too long"),
  description: z.string().trim().min(1, "Description is required"),
  category: z.enum(CATEGORY_VALUES, { message: "Invalid category" }),
  urgency: z.enum(URGENCY_VALUES, { message: "Invalid urgency" }),
});

export interface SubmitResult {
  success?: boolean;
  taskId?: string;
  error?: string;
}

export interface ClientTicketListItem {
  id: string;
  title: string;
  category: RequestCategory | null;
  priority: Priority;
  columnName: string;
  createdAt: Date;
  commentCount: number;
  attachmentCount: number;
}

export async function submitClientTicket(
  projectId: string,
  formData: FormData,
): Promise<SubmitResult> {
  let access;
  try {
    access = await requireClientTicketAccess(projectId);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Forbidden" };
  }

  const parsed = submitSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description"),
    category: formData.get("category"),
    urgency: formData.get("urgency"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const { title, description, category, urgency } = parsed.data;

  try {
    const { subprojectId, newColumnId } = await ensureClientRequestsSubproject(projectId);

    const maxPosition = await prisma.task.findFirst({
      where: { columnId: newColumnId },
      orderBy: { position: "desc" },
      select: { position: true },
    });

    const task = await prisma.task.create({
      data: {
        title,
        description,
        position: (maxPosition?.position ?? -1) + 1,
        priority: urgency as Priority,
        requestCategory: category,
        columnId: newColumnId,
        projectId,
        subprojectId,
        creatorId: access.userId,
      },
    });

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        name: true,
        owner: { select: { id: true, name: true, email: true } },
        members: { select: { id: true, name: true, email: true } },
      },
    });

    if (project) {
      const recipientIds = new Set<string>();
      recipientIds.add(project.owner.id);
      for (const m of project.members) recipientIds.add(m.id);
      recipientIds.delete(access.userId);

      const submitter = await prisma.user.findUnique({
        where: { id: access.userId },
        select: { name: true, email: true },
      });
      const submitterName = submitter?.name ?? submitter?.email ?? "Client";

      const descriptionPreview =
        description.length > 280 ? description.slice(0, 280) + "…" : description;

      for (const userId of await withoutAgencyUsers([...recipientIds])) {
        await queueEmailWithRoleCheck(
          userId,
          EmailType.CLIENT_REQUEST_SUBMITTED,
          "TASK_CREATED",
          {
            taskId: task.id,
            projectId,
            metadata: {
              submitterName,
              category,
              urgency,
              titlePreview: title,
              descriptionPreview,
              projectName: project.name,
            },
          },
        );
        await prisma.notification.create({
          data: {
            userId,
            type: "TASK_CREATED",
            title: `New client request: ${title}`,
            message: `${submitterName} submitted a ${category.toLowerCase().replace("_", " ")} request.`,
            taskId: task.id,
          },
        });
      }
    }

    logActivity({
      projectId,
      subprojectId,
      taskId: task.id,
      userId: access.userId,
      type: ActivityTypes.CLIENT_REQUEST_SUBMITTED,
      metadata: { category, urgency, title },
    });

    revalidatePath(`/projects/${projectId}`);
    return { success: true, taskId: task.id };
  } catch (err) {
    console.error("submitClientTicket failed:", err);
    return { error: "Failed to submit request" };
  }
}

export async function listMyClientTickets(projectId: string): Promise<ClientTicketListItem[]> {
  let access;
  try {
    access = await requireClientTicketAccess(projectId);
  } catch {
    return [];
  }

  const rows = await prisma.task.findMany({
    where: {
      projectId,
      subproject: { isClientRequests: true },
      ...(access.kind === "client" ? { creatorId: access.userId } : {}),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      requestCategory: true,
      priority: true,
      createdAt: true,
      column: { select: { name: true } },
      _count: { select: { comments: true, attachments: true } },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    category: r.requestCategory as RequestCategory | null,
    priority: r.priority,
    columnName: r.column.name,
    createdAt: r.createdAt,
    commentCount: r._count.comments,
    attachmentCount: r._count.attachments,
  }));
}

export async function listProjectClientTickets(projectId: string): Promise<ClientTicketListItem[]> {
  let access;
  try {
    access = await requireClientTicketAccess(projectId);
  } catch {
    return [];
  }
  if (access.kind === "client") return listMyClientTickets(projectId);

  const rows = await prisma.task.findMany({
    where: { projectId, subproject: { isClientRequests: true } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      requestCategory: true,
      priority: true,
      createdAt: true,
      column: { select: { name: true } },
      _count: { select: { comments: true, attachments: true } },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    category: r.requestCategory as RequestCategory | null,
    priority: r.priority,
    columnName: r.column.name,
    createdAt: r.createdAt,
    commentCount: r._count.comments,
    attachmentCount: r._count.attachments,
  }));
}

export async function getClientTicket(projectId: string, taskId: string) {
  let access;
  try {
    access = await requireClientTicketAccess(projectId);
  } catch {
    return null;
  }

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      column: { select: { name: true } },
      subproject: { select: { isClientRequests: true } },
      creator: { select: { id: true, name: true, email: true, image: true } },
      attachments: {
        include: { uploadedBy: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "desc" },
      },
      comments: {
        include: { author: { select: { id: true, name: true, email: true, image: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!task || task.projectId !== projectId || !task.subproject?.isClientRequests) {
    return null;
  }
  if (access.kind === "client" && task.creatorId !== access.userId) {
    return null;
  }

  const teamComments = task.comments.filter((c) => c.author.id !== task.creatorId).length;
  const editable = access.kind === "client" && teamComments === 0;

  return { task, editable };
}

const editSchema = z.object({
  description: z.string().trim().min(1).optional(),
  category: z.enum(CATEGORY_VALUES).optional(),
  urgency: z.enum(URGENCY_VALUES).optional(),
});

export async function editClientTicket(
  taskId: string,
  patch: { description?: string; category?: RequestCategory; urgency?: Urgency },
): Promise<{ success?: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const canModify = await canModifyClientTicket(taskId, session.user.id);
  if (!canModify) return { error: "This ticket is locked — a team member has already replied" };

  const parsed = editSchema.safeParse(patch);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  try {
    const updated = await prisma.task.update({
      where: { id: taskId },
      data: {
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.category !== undefined ? { requestCategory: parsed.data.category } : {}),
        ...(parsed.data.urgency !== undefined ? { priority: parsed.data.urgency as Priority } : {}),
      },
      select: { projectId: true },
    });
    revalidatePath(`/projects/${updated.projectId}`);
    return { success: true };
  } catch (err) {
    console.error("editClientTicket failed:", err);
    return { error: "Failed to update request" };
  }
}
