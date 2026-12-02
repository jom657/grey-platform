import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import { uploadFileToDrive, isDriveConfigured } from "@/lib/google-drive";

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
  "application/zip",
  "application/x-rar-compressed",
];

async function saveToLocal(file: File, buffer: Buffer) {
  const uploadsDir = path.join(process.cwd(), "uploads");
  if (!existsSync(uploadsDir)) {
    await mkdir(uploadsDir, { recursive: true });
  }
  const ext = path.extname(file.name);
  const filename = `${randomUUID()}${ext}`;
  await writeFile(path.join(uploadsDir, filename), buffer);
  return {
    filename,
    originalName: file.name,
    mimeType: file.type,
    size: file.size,
    url: `/api/files/${filename}`,
    driveFileId: null,
    storageType: "local",
  };
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const taskId = formData.get("taskId") as string | null;
    const uploadType = (formData.get("uploadType") as string | null) ?? "attachment";

    if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });
    if (!taskId) return NextResponse.json({ error: "No taskId provided" }, { status: 400 });

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File size exceeds 10MB limit" }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: "File type not allowed" }, { status: 400 });
    }

    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { project: { select: { id: true, googleDriveFolderId: true } } },
    });
    if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const projectDriveFolderId = task.project.googleDriveFolderId;

    // ---- ATTACHMENT UPLOADS ----
    if (uploadType !== "comment_image") {
      // Require a project Drive folder — no local fallback
      if (!projectDriveFolderId || !(await isDriveConfigured())) {
        return NextResponse.json(
          { error: "no_project_drive", projectId: task.project.id },
          { status: 422 }
        );
      }

      const driveResult = await uploadFileToDrive(projectDriveFolderId, {
        buffer,
        originalName: file.name,
        mimeType: file.type,
      });

      if (driveResult.success && driveResult.fileId) {
        return NextResponse.json({
          success: true,
          file: {
            filename: driveResult.fileId,
            originalName: file.name,
            mimeType: file.type,
            size: file.size,
            url: `/api/files/${driveResult.fileId}`,
            driveFileId: driveResult.fileId,
            storageType: "google_drive",
          },
        });
      }

      return NextResponse.json({ error: "Google Drive upload failed" }, { status: 500 });
    }

    // ---- COMMENT IMAGE UPLOADS ----
    // 1. Try project Drive
    if (projectDriveFolderId && (await isDriveConfigured())) {
      const driveResult = await uploadFileToDrive(projectDriveFolderId, {
        buffer,
        originalName: file.name,
        mimeType: file.type,
      });
      if (driveResult.success && driveResult.fileId) {
        return NextResponse.json({
          success: true,
          file: {
            filename: driveResult.fileId,
            originalName: file.name,
            mimeType: file.type,
            size: file.size,
            url: `/api/files/${driveResult.fileId}`,
            driveFileId: driveResult.fileId,
            storageType: "google_drive",
          },
        });
      }
      console.warn("Project Drive upload failed, trying General Drive:", driveResult.error);
    }

    // 2. Try General Drive
    if ((await isDriveConfigured())) {
      const settings = await prisma.systemSettings.findUnique({
        where: { id: "singleton" },
        select: { generalDriveFolderId: true },
      });
      const generalFolderId = settings?.generalDriveFolderId;
      if (generalFolderId) {
        const driveResult = await uploadFileToDrive(generalFolderId, {
          buffer,
          originalName: file.name,
          mimeType: file.type,
        });
        if (driveResult.success && driveResult.fileId) {
          return NextResponse.json({
            success: true,
            file: {
              filename: driveResult.fileId,
              originalName: file.name,
              mimeType: file.type,
              size: file.size,
              url: `/api/files/${driveResult.fileId}`,
              driveFileId: driveResult.fileId,
              storageType: "google_drive",
            },
          });
        }
        console.warn("General Drive upload failed, falling back to local:", driveResult.error);
      }
    }

    // 3. Fall back to local storage
    const localFile = await saveToLocal(file, buffer);
    return NextResponse.json({ success: true, file: localFile });
  } catch (error) {
    console.error("Error uploading file:", error);
    return NextResponse.json({ error: "Failed to upload file" }, { status: 500 });
  }
}
