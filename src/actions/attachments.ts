"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { deleteFileFromDrive } from "@/lib/google-drive";

export interface AttachmentType {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
  driveFileId: string | null;
  storageType: string;
  taskId: string;
  uploadedById: string;
  createdAt: Date;
  uploadedBy: {
    id: string;
    name: string | null;
    email: string;
  };
}

export async function getTaskAttachments(taskId: string): Promise<AttachmentType[]> {
  const session = await auth();
  if (!session?.user) {
    return [];
  }

  const attachments = await prisma.attachment.findMany({
    where: { taskId },
    include: {
      uploadedBy: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return attachments as AttachmentType[];
}

export async function createAttachment(
  taskId: string,
  data: {
    filename: string;
    originalName: string;
    mimeType: string;
    size: number;
    url: string;
    driveFileId?: string | null;
    storageType?: string;
  }
): Promise<{ success: boolean; attachment?: AttachmentType; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized - no session" };
  }

  console.log("createAttachment called with:", { taskId, data, userId: session.user.id });

  try {
    // Get the task to find its projectId for revalidation
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });

    console.log("Task found:", task);

    if (!task) {
      return { success: false, error: `Task not found: ${taskId}` };
    }

    const attachment = await prisma.attachment.create({
      data: {
        filename: data.filename,
        originalName: data.originalName,
        mimeType: data.mimeType,
        size: data.size,
        url: data.url,
        driveFileId: data.driveFileId || null,
        storageType: data.storageType || "local",
        taskId,
        uploadedById: session.user.id,
      },
      include: {
        uploadedBy: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    console.log("Attachment created:", attachment);

    revalidatePath(`/projects/${task.projectId}`);
    return { success: true, attachment: attachment as AttachmentType };
  } catch (error) {
    console.error("Failed to create attachment:", error);
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    return { success: false, error: `Failed to create attachment: ${errorMessage}` };
  }
}

export async function deleteAttachment(
  attachmentId: string
): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const attachment = await prisma.attachment.findUnique({
      where: { id: attachmentId },
      include: {
        task: {
          select: { projectId: true },
        },
      },
    });

    if (!attachment) {
      return { success: false, error: "Attachment not found" };
    }

    // If stored in Google Drive, delete from Drive first
    if (attachment.storageType === "google_drive" && attachment.driveFileId) {
      const driveResult = await deleteFileFromDrive(attachment.driveFileId);
      if (!driveResult.success) {
        console.error("Failed to delete file from Google Drive:", driveResult.error);
        // Continue with database deletion even if Drive deletion fails
      }
    }

    // Delete the attachment record
    await prisma.attachment.delete({
      where: { id: attachmentId },
    });

    revalidatePath(`/projects/${attachment.task.projectId}`);
    return { success: true };
  } catch {
    return { success: false, error: "Failed to delete attachment" };
  }
}

export async function getAttachment(
  attachmentId: string
): Promise<AttachmentType | null> {
  const session = await auth();
  if (!session?.user) {
    return null;
  }

  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    include: {
      uploadedBy: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });

  return attachment as AttachmentType | null;
}
