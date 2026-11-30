// Authenticated streaming proxy for LSA call recordings.
//
// Call audio is customer PII, so the archived MP3 in the client's Drive is kept
// PRIVATE (never anyone-viewable). The in-app <audio> player points here; this
// route verifies the caller is ADMIN/MANAGER, pulls the file from Drive
// server-side, and streams it back with Range support so seeking works.

import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { downloadFileFromDrive } from "@/lib/google-drive";
import { clientDriveOrNull } from "@/lib/platform/client-drive";
import { lsaDriveOwner } from "@/lib/lsa/recordings-drive";

export const dynamic = "force-dynamic";

// Node Buffer isn't in the web `BodyInit` union — hand `Response` a fresh
// ArrayBuffer-backed Uint8Array (matches src/app/api/files/[filename]).
function toBody(buf: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(buf);
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  const session = await auth();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") {
    return new Response("Forbidden", { status: 403 });
  }

  const { messageId } = await params;
  const msg = await prisma.lsaMessage.findUnique({
    where: { id: messageId },
    select: { callRecordingDriveFileId: true, lead: { select: { lsaCustomerId: true } } },
  });
  if (!msg?.callRecordingDriveFileId) {
    return new Response("Not found", { status: 404 });
  }

  // House recordings live in the env Drive, agency ones in the grey account's.
  const fileId = msg.callRecordingDriveFileId;
  const cd = await clientDriveOrNull(await lsaDriveOwner(msg.lead.lsaCustomerId), fileId, "lsa-recordings");
  if (!cd) return new Response("Recording unavailable", { status: 503 });
  const file = await downloadFileFromDrive(fileId, cd.drive);
  if (!file) return new Response("Recording unavailable", { status: 502 });

  const contentType = file.mimeType?.startsWith("audio/")
    ? file.mimeType
    : "audio/mpeg";
  const total = file.buffer.length;

  // Range request → 206 partial content so the <audio> element can seek.
  const range = req.headers.get("range");
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? parseInt(match[2], 10) : total - 1;
      if (start <= end && start < total) {
        const clampedEnd = Math.min(end, total - 1);
        const chunk = file.buffer.subarray(start, clampedEnd + 1);
        return new NextResponse(toBody(chunk), {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(chunk.length),
            "Content-Range": `bytes ${start}-${clampedEnd}/${total}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=3600",
          },
        });
      }
    }
    return new Response("Range Not Satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }

  return new NextResponse(toBody(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(total),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
