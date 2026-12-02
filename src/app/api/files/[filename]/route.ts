import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readFile } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { downloadFileFromDrive, isDriveConfigured } from "@/lib/google-drive";

interface RouteContext {
  params: Promise<{ filename: string }>;
}

// MIME type lookup for common extensions
const MIME_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".zip": "application/zip",
  ".rar": "application/x-rar-compressed",
};

function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

export async function GET(request: NextRequest, context: RouteContext) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { filename } = await context.params;

  if (!filename) {
    return NextResponse.json({ error: "Filename required" }, { status: 400 });
  }

  // Prevent directory traversal
  const sanitized = path.basename(filename);

  // 1. Try local file first
  const localPath = path.join(process.cwd(), "uploads", sanitized);
  if (existsSync(localPath)) {
    const buffer = await readFile(localPath);
    const mimeType = getMimeType(sanitized);

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mimeType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  // Also check public/uploads for backwards compatibility
  const publicPath = path.join(process.cwd(), "public", "uploads", sanitized);
  if (existsSync(publicPath)) {
    const buffer = await readFile(publicPath);
    const mimeType = getMimeType(sanitized);

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mimeType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  // 2. Try Google Drive if configured — but ONLY for non-avatar files.
  // Avatars are uploaded local-only via /api/upload/avatar; they never
  // get pushed to Drive. On Railway redeploys the uploads/ directory is
  // ephemeral, so old avatars vanish — without this short-circuit, every
  // page load that renders an orphaned avatar would hit Drive (which
  // doesn't have the file either) and spam "File not found" errors into
  // the logs on every avatar lookup.
  if ((await isDriveConfigured()) && !sanitized.startsWith("avatar-")) {
    const driveFile = await downloadFileFromDrive(sanitized);
    if (driveFile) {
      return new NextResponse(new Uint8Array(driveFile.buffer), {
        headers: {
          "Content-Type": driveFile.mimeType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }
  }

  return NextResponse.json({ error: "File not found" }, { status: 404 });
}
