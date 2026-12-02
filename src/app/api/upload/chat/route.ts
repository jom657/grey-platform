import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import { uploadFileToDrive, isDriveConfigured } from "@/lib/google-drive";

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB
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
  "text/plain",
  "text/csv",
  "application/zip",
];

async function saveToLocal(file: File, buffer: Buffer) {
  const uploadsDir = path.join(process.cwd(), "uploads");
  if (!existsSync(uploadsDir)) {
    await mkdir(uploadsDir, { recursive: true });
  }
  const ext = path.extname(file.name) || ".bin";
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
    const projectId = formData.get("projectId") as string | null;

    if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });
    if (!projectId) return NextResponse.json({ error: "No projectId provided" }, { status: 400 });

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File size exceeds 20 MB limit" }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: "File type not allowed" }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    // Fetch project Drive folder
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { googleDriveFolderId: true },
    });
    const projectDriveFolderId = project?.googleDriveFolderId;

    // 1. Try project Drive folder
    if (projectDriveFolderId && (await isDriveConfigured())) {
      const result = await uploadFileToDrive(projectDriveFolderId, {
        buffer,
        originalName: file.name,
        mimeType: file.type,
      });
      if (result.success && result.fileId) {
        return NextResponse.json({
          success: true,
          file: {
            filename: result.fileId,
            originalName: file.name,
            mimeType: file.type,
            size: file.size,
            url: `/api/files/${result.fileId}`,
            driveFileId: result.fileId,
            storageType: "google_drive",
          },
        });
      }
    }

    // 2. Try general Drive folder
    if ((await isDriveConfigured())) {
      const settings = await prisma.systemSettings.findUnique({
        where: { id: "singleton" },
        select: { generalDriveFolderId: true },
      });
      const generalFolderId = settings?.generalDriveFolderId;
      if (generalFolderId) {
        const result = await uploadFileToDrive(generalFolderId, {
          buffer,
          originalName: file.name,
          mimeType: file.type,
        });
        if (result.success && result.fileId) {
          return NextResponse.json({
            success: true,
            file: {
              filename: result.fileId,
              originalName: file.name,
              mimeType: file.type,
              size: file.size,
              url: `/api/files/${result.fileId}`,
              driveFileId: result.fileId,
              storageType: "google_drive",
            },
          });
        }
      }
    }

    // 3. Fallback to local storage
    const localFile = await saveToLocal(file, buffer);
    return NextResponse.json({ success: true, file: localFile });
  } catch (error) {
    console.error("Chat upload error:", error);
    return NextResponse.json({ error: "Failed to upload file" }, { status: 500 });
  }
}
