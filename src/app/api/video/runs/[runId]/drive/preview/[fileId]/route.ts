import sharp from "sharp";
import { NextResponse } from "next/server";
import { fetchPreview } from "@/lib/photos/drive";
import { ClientDriveError, isInside } from "@/lib/video-editor/client-drive";
import { kindOf } from "@/lib/video-editor/sources";
import { withClientDrive } from "@/lib/video-editor/client-drive-route";
import { videoProjectOwner } from "@/lib/video-editor/owner";

// GET /api/video/runs/[runId]/drive/preview/[fileId]?t=<run token>
// A small JPEG (≤ 640 px, no metadata) of a client photo, or a video's Drive
// thumbnail, so the agent can judge a file before picking it. Never the full file.

export const maxDuration = 60;
const SIZE = 640;

export async function GET(req: Request, { params }: { params: Promise<{ runId: string; fileId: string }> }) {
  const { runId, fileId } = await params;
  return withClientDrive(req, runId, async ({ api, rootId, drive, projectId }) => {
    const meta = await api.get(fileId).catch(() => null);
    if (!meta) throw new ClientDriveError("File not found", 404);
    const kind = kindOf(meta.mimeType);
    if (kind !== "IMAGE" && kind !== "VIDEO") throw new ClientDriveError("Previews are for photos and videos only");
    if (!(await isInside(api, rootId, fileId))) throw new ClientDriveError("That file is outside the client's Drive", 403);

    let jpeg: Buffer;
    if (kind === "IMAGE") jpeg = await fetchPreview(fileId, SIZE, await videoProjectOwner(projectId));
    else {
      // Videos: Drive's thumbnail only (never download the video for a preview).
      const token = await drive.accessToken();
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=thumbnailLink&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const link = res.ok ? ((await res.json()) as { thumbnailLink?: string }).thumbnailLink : undefined;
      if (!link) throw new ClientDriveError("No preview for this video yet. Pick it and look at its frames instead.", 404);
      const img = await fetch(link.replace(/=s\d+$/, `=s${SIZE}`), { headers: { Authorization: `Bearer ${token}` } });
      if (!img.ok) throw new ClientDriveError("Couldn't load the video's preview", 502);
      jpeg = Buffer.from(await img.arrayBuffer());
    }
    const out = await sharp(jpeg).rotate().resize({ width: SIZE, height: SIZE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    return new NextResponse(new Uint8Array(out), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
  });
}
