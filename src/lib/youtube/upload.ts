// Upload a blog post's adopted Q&A Short to the client's connected YouTube
// channel. Only ever runs from a team member's click (the approval): no cron,
// no queue, no auto-retry. Claim → metadata → Drive → resumable upload → store.
import prisma from "@/lib/prisma";
import { getConnection, markConnectionBroken, BROKEN_CONNECTION } from "@/lib/youtube/connection";
import { forgetAccessToken, getAccessToken, YoutubeAuthError } from "@/lib/youtube/oauth";
import { buildYoutubeMeta } from "@/lib/youtube/meta";
import { downloadFile } from "@/lib/blog/video/drive";
import { localMapFor } from "@/lib/blog/template/map";
import { stateFromAddress } from "@/lib/photos/service-area";
import { notifyDiscord } from "@/lib/notifications/discord";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

export const STALE_UPLOAD_MS = 30 * 60 * 1000;
// Every Google call ends well inside the stale window, so a reclaimed row can't
// race a still-running upload into a duplicate Short.
const INIT_TIMEOUT_MS = 30_000;
const PUT_TIMEOUT_MS = 15 * 60 * 1000;
export const QUOTA_MESSAGE = "YouTube's daily upload limit is used up. Try again tomorrow.";
export const FORCED_PRIVATE_MESSAGE = "YouTube kept this private: the Google Cloud project needs YouTube's API audit.";
export const WAIT_WORDPRESS_MESSAGE = "Publish the post first so the description can link to it.";
export const SIGNIN_REJECTED_MESSAGE = "YouTube rejected the sign-in. Try again, or reconnect YouTube in Blog settings.";

export type UploadResult = { ok: true; url: string; privacy: string; forcedPrivate: boolean } | { ok: false; error: string };
export type GateReason = "NO_VIDEO" | "NOT_CONNECTED" | "BROKEN" | "WAIT_WORDPRESS" | "UPLOADED" | "UPLOADING";

export function uploadGate(
  input: {
    hasVideo: boolean;
    connection: { lastError: string | null } | null;
    wpConfigured: boolean;
    wpUrl: string | null;
    youtubeStatus: string | null;
    claimedAt: Date | null;
  },
  now: Date
): { ok: true } | { ok: false; reason: GateReason } {
  if (!input.hasVideo) return { ok: false, reason: "NO_VIDEO" };
  if (input.youtubeStatus === "UPLOADED") return { ok: false, reason: "UPLOADED" };
  if (input.youtubeStatus === "UPLOADING" && input.claimedAt && now.getTime() - input.claimedAt.getTime() < STALE_UPLOAD_MS)
    return { ok: false, reason: "UPLOADING" };
  if (!input.connection) return { ok: false, reason: "NOT_CONNECTED" };
  if (input.connection.lastError) return { ok: false, reason: "BROKEN" };
  if (input.wpConfigured && !input.wpUrl) return { ok: false, reason: "WAIT_WORDPRESS" };
  return { ok: true };
}

const GATE_MESSAGE: Record<GateReason, string> = {
  NO_VIDEO: "This post has no finished video yet",
  NOT_CONNECTED: "Connect YouTube in Blog settings first",
  BROKEN: BROKEN_CONNECTION,
  WAIT_WORDPRESS: WAIT_WORDPRESS_MESSAGE,
  UPLOADED: "Already uploaded",
  UPLOADING: "Already uploading or uploaded",
};

/** "1 Main St, Tampa, FL 33602" → "Tampa, FL"; null when the address doesn't say. */
export function cityStateFromAddress(address: string | null | undefined): string | null {
  const state = stateFromAddress(address);
  if (!state) return null;
  const parts = (address ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const city = parts.length >= 2 ? parts[parts.length - 2] : null;
  return city && !/\d/.test(city) ? `${city}, ${state}` : null;
}

/** Everything the upload needs, loaded once (also used for the card's preview). */
export async function loadUploadInputs(postId: string) {
  const post = await prisma.blogPost.findUnique({
    where: { id: postId },
    select: {
      id: true,
      title: true,
      metaDescription: true,
      wpUrl: true,
      localArea: true,
      clientAccountId: true,
      clientAccount: { select: { businessName: true, phone: true, address: true } },
      video: {
        select: {
          id: true,
          status: true,
          driveFileId: true,
          title: true,
          caption: true,
          hashtags: true,
          youtubeStatus: true,
          youtubeClaimedAt: true,
          youtubeVideoId: true,
          youtubeUrl: true,
          youtubePrivacy: true,
          youtubeError: true,
          youtubeUploadedAt: true,
        },
      },
    },
  });
  if (!post) return null;
  const [connection, cfg] = await Promise.all([
    getConnection(post.clientAccountId),
    prisma.blogAutomationConfig.findUnique({
      where: { clientAccountId: post.clientAccountId },
      select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
    }),
  ]);
  const wpConfigured = !!(cfg?.wpSiteUrl && cfg.wpUsername && cfg.wpAppPasswordEnc);
  const v = post.video;
  const gate = uploadGate(
    {
      hasVideo: !!(v && v.status === "READY" && v.driveFileId),
      connection: connection ? { lastError: connection.lastError } : null,
      wpConfigured,
      wpUrl: post.wpUrl,
      youtubeStatus: v?.youtubeStatus ?? null,
      claimedAt: v?.youtubeClaimedAt ?? null,
    },
    new Date()
  );
  return { post, video: v, connection, gate };
}

export async function buildMetaFor(post: NonNullable<Awaited<ReturnType<typeof loadUploadInputs>>>["post"]) {
  const map = await localMapFor(post.clientAccountId, post.localArea);
  const v = post.video;
  return buildYoutubeMeta({
    title: v?.title ?? null,
    postTitle: post.title,
    caption: v?.caption ?? null,
    metaDescription: post.metaDescription,
    businessName: post.clientAccount.businessName,
    phone: post.clientAccount.phone,
    cityState: cityStateFromAddress(post.clientAccount.address),
    postUrl: post.wpUrl,
    mapsUri: map?.mapsUri ?? null,
    hashtags: Array.isArray(v?.hashtags) ? (v.hashtags as unknown[]).map(String) : [],
  });
}

class UploadError extends Error {
  constructor(
    message: string,
    public unauthorized = false
  ) {
    super(message);
  }
}

async function googleError(res: { status: number; text: () => Promise<string> }): Promise<UploadError> {
  const raw = await res.text().catch(() => "");
  if (res.status === 401) return new UploadError(SIGNIN_REJECTED_MESSAGE, true);
  if (res.status === 403 && /quotaExceeded|dailyLimitExceeded|uploadLimitExceeded/.test(raw)) return new UploadError(QUOTA_MESSAGE);
  let msg = "";
  try {
    msg = (JSON.parse(raw) as { error?: { message?: string } }).error?.message ?? "";
  } catch {
    // not JSON
  }
  return new UploadError(`YouTube upload failed (${res.status})${msg ? `: ${msg.slice(0, 200)}` : ""}`);
}

export async function uploadBlogVideo(postId: string, userId: string): Promise<UploadResult> {
  assertOutboundAllowed("youtube", postId);
  const inputs = await loadUploadInputs(postId);
  if (!inputs) return { ok: false, error: "Post not found" };
  const { post, video, connection, gate } = inputs;
  if (!gate.ok) return { ok: false, error: GATE_MESSAGE[gate.reason] };
  if (!video?.driveFileId || !connection) return { ok: false, error: GATE_MESSAGE.NO_VIDEO };

  const now = new Date();
  const claimed = await prisma.blogVideo.updateMany({
    where: {
      id: video.id,
      OR: [
        { youtubeStatus: null },
        { youtubeStatus: "FAILED" },
        { youtubeStatus: "UPLOADING", youtubeClaimedAt: { lt: new Date(now.getTime() - STALE_UPLOAD_MS) } },
        { youtubeStatus: "UPLOADING", youtubeClaimedAt: null },
      ],
    },
    data: { youtubeStatus: "UPLOADING", youtubeClaimedAt: now, youtubeError: null },
  });
  if (claimed.count === 0) return { ok: false, error: GATE_MESSAGE.UPLOADING };

  try {
    const meta = await buildMetaFor(post);
    const token = await getAccessToken(connection.id, connection.refreshTokenEnc);
    const bytes = await downloadFile(video.driveFileId, { clientAccountId: post.clientAccountId });

    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "video/mp4",
        "X-Upload-Content-Length": String(bytes.length),
      },
      body: JSON.stringify({
        snippet: { title: meta.title, description: meta.description, tags: meta.tags, categoryId: "26", defaultLanguage: "en" },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false, embeddable: true },
      }),
      signal: AbortSignal.timeout(INIT_TIMEOUT_MS),
    });
    if (!init.ok) throw await googleError(init);
    const session = init.headers.get("location");
    if (!session) throw new UploadError("YouTube didn't start the upload, try again");

    const put = await fetch(session, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) },
      body: bytes as unknown as BodyInit, // a Buffer is a Uint8Array: no second copy of the video
      signal: AbortSignal.timeout(PUT_TIMEOUT_MS),
    });
    if (!put.ok) throw await googleError(put);
    const out = (await put.json()) as { id?: string; status?: { privacyStatus?: string } };
    if (!out.id) throw new UploadError("YouTube returned no video id");

    const privacy = out.status?.privacyStatus ?? "public";
    const url = `https://youtube.com/shorts/${out.id}`;
    await prisma.blogVideo.update({
      where: { id: video.id },
      data: {
        youtubeStatus: "UPLOADED",
        youtubeVideoId: out.id,
        youtubeUrl: url,
        youtubePrivacy: privacy,
        youtubeError: null,
        youtubeUploadedAt: new Date(),
        youtubeUploadedById: userId,
      },
    });
    const forcedPrivate = privacy === "private";
    void notifyDiscord("blog-syndication", {
      content: `▶️ ${post.clientAccount.businessName}: Short uploaded to YouTube ${url}${forcedPrivate ? " (private: needs YouTube's API audit)" : ""}`,
    });
    return { ok: true, url, privacy, forcedPrivate };
  } catch (e) {
    let error: string;
    if (e instanceof YoutubeAuthError && e.code === "INVALID_GRANT") {
      await markConnectionBroken(connection.id);
      error = BROKEN_CONNECTION;
    } else if (e instanceof UploadError && e.unauthorized) {
      forgetAccessToken(connection.id);
      error = e.message;
    } else {
      error = e instanceof Error ? e.message : String(e);
    }
    await prisma.blogVideo.update({ where: { id: video.id }, data: { youtubeStatus: "FAILED", youtubeError: error } });
    return { ok: false, error };
  }
}
