import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import {
  extractFolderIdFromUrl,
  validateFolderId,
  isDriveConfigured,
} from "@/lib/google-drive";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// PUT /api/ext/projects/[projectId]/drive-folder — Set Drive folder
// Body: { "folderUrl": "https://drive.google.com/drive/folders/..." }
// ---------------------------------------------------------------------------
export async function PUT(request: Request, context: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await context.params;

  // Check Drive is configured on the server
  if (!(await isDriveConfigured())) {
    return NextResponse.json(
      { success: false, error: "Google Drive is not configured on this server" },
      { status: 400 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const folderUrl = typeof body.folderUrl === "string" ? body.folderUrl.trim() : "";
  if (!folderUrl) {
    return NextResponse.json(
      { success: false, error: "folderUrl is required" },
      { status: 400 }
    );
  }

  try {
    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!project) {
      return NextResponse.json(
        { success: false, error: "Project not found" },
        { status: 404 }
      );
    }

    // Extract folder ID from the URL
    const folderId = extractFolderIdFromUrl(folderUrl);
    if (!folderId) {
      return NextResponse.json(
        { success: false, error: "Invalid folder URL format. Provide a Google Drive folder URL or folder ID." },
        { status: 400 }
      );
    }

    // Validate the folder exists and is accessible
    const validation = await validateFolderId(folderId);
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error || "Folder is not accessible" },
        { status: 400 }
      );
    }

    // Update the project
    await prisma.project.update({
      where: { id: projectId },
      data: { googleDriveFolderId: folderId },
    });

    return NextResponse.json({
      success: true,
      data: {
        projectId,
        folderId,
        folderName: validation.name || null,
      },
    });
  } catch (err) {
    console.error("[API] PUT /api/ext/projects/[projectId]/drive-folder error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to set Drive folder" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/projects/[projectId]/drive-folder — Remove Drive folder
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, context: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await context.params;

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, googleDriveFolderId: true },
    });
    if (!project) {
      return NextResponse.json(
        { success: false, error: "Project not found" },
        { status: 404 }
      );
    }

    if (!project.googleDriveFolderId) {
      return NextResponse.json({
        success: true,
        data: { projectId, message: "No Drive folder was configured" },
      });
    }

    await prisma.project.update({
      where: { id: projectId },
      data: { googleDriveFolderId: null },
    });

    return NextResponse.json({
      success: true,
      data: { projectId, message: "Drive folder removed" },
    });
  } catch (err) {
    console.error("[API] DELETE /api/ext/projects/[projectId]/drive-folder error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to remove Drive folder" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/drive-folder — Get current Drive folder
// ---------------------------------------------------------------------------
export async function GET(request: Request, context: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await context.params;

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, googleDriveFolderId: true },
    });
    if (!project) {
      return NextResponse.json(
        { success: false, error: "Project not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        projectId,
        folderId: project.googleDriveFolderId,
        folderUrl: project.googleDriveFolderId
          ? `https://drive.google.com/drive/folders/${project.googleDriveFolderId}`
          : null,
      },
    });
  } catch (err) {
    console.error("[API] GET /api/ext/projects/[projectId]/drive-folder error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to get Drive folder" },
      { status: 500 }
    );
  }
}
