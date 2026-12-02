import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import { uploadFileToDrive, isDriveConfigured } from "@/lib/google-drive";

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB for overview files (images/screenshots)
const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",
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
    driveFileId: null as string | null,
    storageType: "local",
  };
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const overviewId = formData.get("overviewId") as string | null;

    if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });
    if (!overviewId) return NextResponse.json({ error: "No overviewId provided" }, { status: 400 });

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File size exceeds 20MB limit" }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: "File type not allowed" }, { status: 400 });
    }

    // Verify user has access to this overview's project
    const overview = await prisma.projectOverview.findUnique({
      where: { id: overviewId },
      select: {
        project: {
          select: {
            id: true,
            googleDriveFolderId: true,
            ownerId: true,
            members: { select: { id: true } },
          },
        },
      },
    });

    if (!overview) {
      return NextResponse.json({ error: "Overview not found" }, { status: 404 });
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    });
    const isAdmin = currentUser?.role === "ADMIN";
    const isOwner = overview.project.ownerId === session.user.id;
    const isMember = overview.project.members.some((m) => m.id === session.user.id);

    if (!isAdmin && !isOwner && !isMember) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const projectDriveFolderId = overview.project.googleDriveFolderId;

    let fileData: {
      filename: string;
      originalName: string;
      mimeType: string;
      size: number;
      url: string;
      driveFileId: string | null;
      storageType: string;
    };

    // 1. Try project Drive
    if (projectDriveFolderId && (await isDriveConfigured())) {
      const driveResult = await uploadFileToDrive(projectDriveFolderId, {
        buffer,
        originalName: file.name,
        mimeType: file.type,
      });
      if (driveResult.success && driveResult.fileId) {
        fileData = {
          filename: driveResult.fileId,
          originalName: file.name,
          mimeType: file.type,
          size: file.size,
          url: `/api/files/${driveResult.fileId}`,
          driveFileId: driveResult.fileId,
          storageType: "google_drive",
        };
      } else {
        console.warn("Project Drive upload failed for overview, trying General Drive:", driveResult.error);
        fileData = await saveToLocal(file, buffer);
      }
    } else if ((await isDriveConfigured())) {
      // 2. Try General Drive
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
          fileData = {
            filename: driveResult.fileId,
            originalName: file.name,
            mimeType: file.type,
            size: file.size,
            url: `/api/files/${driveResult.fileId}`,
            driveFileId: driveResult.fileId,
            storageType: "google_drive",
          };
        } else {
          fileData = await saveToLocal(file, buffer);
        }
      } else {
        fileData = await saveToLocal(file, buffer);
      }
    } else {
      // 3. Fall back to local storage
      fileData = await saveToLocal(file, buffer);
    }

    // Create OverviewFile record
    const overviewFile = await prisma.overviewFile.create({
      data: {
        overviewId,
        filename: fileData.filename,
        originalName: fileData.originalName,
        mimeType: fileData.mimeType,
        size: fileData.size,
        url: fileData.url,
        driveFileId: fileData.driveFileId,
        storageType: fileData.storageType,
        uploadedById: session.user.id,
      },
      include: {
        uploadedBy: { select: { name: true, email: true } },
      },
    });

    return NextResponse.json({ success: true, file: overviewFile });
  } catch (error) {
    console.error("Error uploading overview file:", error);
    return NextResponse.json({ error: "Failed to upload file" }, { status: 500 });
  }
}
