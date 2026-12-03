// Streams a Drive file through MagnetOS without buffering it, passing the request's
// Range header so <video> seeking and curl resumes work. `owner` = whose file it is
// (house env Drive, or the grey account for agency clients).
import { DriveAccountError, getClientDrive, type DriveOwner } from "@/lib/platform/client-drive";

const PASS_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"];

export async function streamDriveFile(
  fileId: string,
  req: Request,
  owner: DriveOwner,
  opts: { download?: string } = {}
): Promise<Response> {
  let token: string;
  try {
    token = await (await getClientDrive(owner, fileId)).accessToken();
  } catch (err) {
    if (err instanceof DriveAccountError) return Response.json({ error: err.message }, { status: 503 });
    throw err;
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const range = req.headers.get("range");
  if (range) headers.Range = range;
  const upstream = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
    headers,
  });
  if (!upstream.ok && upstream.status !== 206)
    return Response.json({ error: `Drive file unavailable (${upstream.status})` }, { status: upstream.status === 404 ? 404 : 502 });
  const out = new Headers({ "Cache-Control": "private, no-store" });
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  if (!out.has("accept-ranges")) out.set("accept-ranges", "bytes");
  if (opts.download) {
    // Header values must be Latin-1: ASCII fallback + the real name per RFC 5987.
    const ascii = opts.download.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "") || "video";
    out.set("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(opts.download)}`);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
