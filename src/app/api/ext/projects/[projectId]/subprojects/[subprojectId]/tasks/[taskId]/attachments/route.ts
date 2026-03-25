import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string; taskId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects/[subprojectId]/tasks/[taskId]/attachments
// Returns all file attachments on a task.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId, taskId } = await params;

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, projectId: true, subprojectId: true },
  });

  if (!task || task.projectId !== projectId || task.subprojectId !== subprojectId) {
    return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
  }

  const attachments = await prisma.attachment.findMany({
    where: { taskId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      filename: true,
      originalName: true,
      mimeType: true,
      size: true,
      url: true,
      driveFileId: true,
      storageType: true,
      createdAt: true,
      uploadedBy: { select: { id: true, name: true, email: true } },
    },
  });

  return NextResponse.json({ success: true, data: attachments });
}
