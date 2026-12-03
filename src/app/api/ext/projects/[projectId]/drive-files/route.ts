import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { listDriveFolder } from "@/lib/google-drive";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/drive-files?q=optional_search
// Lists (and optionally searches) files in the project's linked Drive folder.
// Returns 404 if no Drive folder is configured for the project.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q") || undefined;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, googleDriveFolderId: true },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  if (!project.googleDriveFolderId) {
    return NextResponse.json(
      { success: false, error: "No Google Drive folder configured for this project" },
      { status: 404 }
    );
  }

  const listing = await listDriveFolder(project.googleDriveFolderId, query);

  if (!listing.ok) {
    // drive.file: a folder the platform didn't create can't be read (409, plain message).
    if (listing.reason === "not_visible") {
      return NextResponse.json({ success: false, error: listing.error }, { status: 409 });
    }
    return NextResponse.json(
      { success: false, error: "Google Drive is not configured on this server or listing failed" },
      { status: 503 }
    );
  }
  const files = listing.files;

  return NextResponse.json({
    success: true,
    data: files,
    meta: {
      folderId: project.googleDriveFolderId,
      query: query || null,
      count: files.length,
    },
  });
}
