import { Readable, Transform, pipeline } from "stream";
import type { ReadableStream as NodeWebReadableStream } from "stream/web";
import { NextResponse } from "next/server";
import { trashFile, uploadStream } from "@/lib/blog/video/drive";
import { tenantDb } from "@/lib/tenant/db";
import { UPLOAD_OUT, UPLOAD_REFUSAL_TEXT, claimUpload, finishUpload, kindIsRecording, uploadFolderFor } from "@/lib/team-mcp/files";
import { queueTranscript } from "@/lib/team-mcp/transcribe-queue";
import { verifyUploadToken } from "@/lib/team-mcp/upload-token";

// PUT /api/team-mcp/upload/<token>: the one-time upload link `request_file_upload` hands a team agent.
// No session: the signed token alone authorizes it, and the row is re-read through
// tenantDb(token.agencyId) by the token's file AND client. The path is left out of the proxy matcher
// (src/proxy.ts) so the body isn't buffered on the way in. The body is streamed to the client's
// Drive "Uploads" folder through a byte counter and is never held in memory; the row is only STORED
// when exactly the declared number of bytes arrived. Responses never echo a Drive or provider message.

export const runtime = "nodejs";
export const maxDuration = 300; // Not enforced on our host (Railway, next start); the 30-minute limit is the abort signal below.

const UPLOAD_RUN_MS = 30 * 60_000;
const INVALID = "This upload link isn't valid.";
const USED = "This upload link was already used.";
const TOO_LARGE = "The file is larger than the size given when the link was made.";
const DIDNT_FINISH = "The upload didn't finish. Ask for a new link.";

const json = (body: unknown, status: number) => NextResponse.json(body, { status });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function PUT(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = verifyUploadToken(raw);
  if (!token) return json({ error: INVALID }, 401);

  const row = await tenantDb(token.agencyId).clientFile.findFirst({
    where: { id: token.fileId, clientAccountId: token.clientAccountId },
    select: { id: true, sizeBytes: true },
  });
  if (!row) return json({ error: INVALID }, 401);
  const declared = Number(row.sizeBytes);

  // Checked before the claim, so a refused oversize request doesn't use up the link.
  const length = request.headers.get("content-length");
  if (length !== null && Number(length) > declared) return json({ error: TOO_LARGE }, 413);

  const claimed = await claimUpload(token.agencyId, token.fileId);
  if (!claimed) return json({ error: USED }, 409);
  const owner = { clientAccountId: claimed.clientAccountId };

  // Safe mode and the Drive login: checked after the claim, so the row ends FAILED rather than PENDING.
  let folderId: string;
  try {
    const folder = await uploadFolderFor(token.agencyId, claimed.clientAccountId);
    if ("refusal" in folder) {
      await finishUpload(token.agencyId, claimed.id, { failed: true });
      return json({ error: UPLOAD_REFUSAL_TEXT[folder.refusal] }, 503);
    }
    folderId = folder.folderId;
  } catch (e) {
    console.error("[team-mcp upload] Drive folder failed:", msg(e));
    await finishUpload(token.agencyId, claimed.id, { failed: true });
    return json({ error: DIDNT_FINISH }, 500);
  }

  // One signal ends the Drive request: the 30-minute limit, or the body breaking (too many bytes, too
  // few, the client going away). googleapis pipes the body with .pipe(), which never passes a source
  // error on, so the abort is what stops a request whose stream failed.
  const transfer = new AbortController();
  const signal = AbortSignal.any([transfer.signal, AbortSignal.timeout(UPLOAD_RUN_MS)]);
  let received = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      received += chunk.length;
      if (received > declared) return done(new Error("Upload body is larger than declared"));
      done(null, chunk);
    },
    // Short bodies fail before the stream ends, so Drive never completes a file with missing bytes.
    flush(done) {
      done(received === declared ? null : new Error("Upload body is shorter than declared"));
    },
  });

  let up: { id: string; url: string } | null = null;
  try {
    const source = request.body
      ? Readable.fromWeb(request.body as unknown as NodeWebReadableStream<Uint8Array>)
      : Readable.from([]);
    signal.addEventListener("abort", () => source.destroy(), { once: true });
    const piped = pipeline(source, counter, (e) => {
      if (e) transfer.abort(e);
    });
    up = await uploadStream(folderId, claimed.name, claimed.mimeType, piped, owner, { ...UPLOAD_OUT, signal });
    if (signal.aborted || received !== declared) throw new Error(`Upload ended with ${received} of ${declared} bytes`);
  } catch (e) {
    transfer.abort(e);
    console.error("[team-mcp upload] upload failed:", msg(e));
    // A Drive file made anyway (the request completed before the abort landed) is trashed.
    if (up) {
      await trashFile(up.id, owner, UPLOAD_OUT).catch((err) => console.error("[team-mcp upload] trashing a bad upload failed:", msg(err)));
    }
    await finishUpload(token.agencyId, claimed.id, { failed: true });
    return json({ error: DIDNT_FINISH }, 500);
  }

  try {
    await finishUpload(token.agencyId, claimed.id, { driveFileId: up.id, driveUrl: up.url });
  } catch (e) {
    // The file reached Drive but the row couldn't say so: trash it, so no file exists without a STORED row.
    console.error("[team-mcp upload] storing the row failed:", msg(e));
    await trashFile(up.id, owner, UPLOAD_OUT).catch((err) => console.error("[team-mcp upload] trashing an unrecorded upload failed:", msg(err)));
    await finishUpload(token.agencyId, claimed.id, { failed: true }).catch((err) => console.error("[team-mcp upload] marking the row failed failed:", msg(err)));
    return json({ error: DIDNT_FINISH }, 500);
  }
  if (kindIsRecording(claimed.mimeType)) {
    // A failed queue marks the transcript FAILED with a public reason (retry_transcript); the file is stored either way.
    await queueTranscript(token.agencyId, claimed.id).catch((e) => console.error("[team-mcp upload] transcript queue failed:", msg(e)));
  }
  return json({ ok: true, fileId: claimed.id }, 200);
}
