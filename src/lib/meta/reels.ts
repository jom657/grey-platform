// Publish a Reel on a Facebook Page: start an upload session, let Facebook pull
// the MP4 from our signed URL (file_url header: no bytes pass through MagnetOS),
// then finish with video_state=PUBLISHED.
import { graphFetch, graphVersion } from "@/lib/meta/graph";
import { metaErrorFrom } from "@/lib/meta/errors";

const UPLOAD_TIMEOUT_MS = 60_000;
const PUBLISH_TIMEOUT_MS = 30_000;

export async function publishFacebookReel(p: {
  pageId: string;
  pageToken: string;
  videoUrl: string;
  description: string;
  /** Called with the video id before the upload, so a retry can check whether it went live. */
  onStarted?: (videoId: string) => Promise<void>;
}): Promise<{ videoId: string; url: string }> {
  const start = await graphFetch<{ video_id?: string }>(`/${p.pageId}/video_reels`, {
    token: p.pageToken,
    method: "POST",
    params: { upload_phase: "start" },
  });
  const videoId = start.video_id;
  if (!videoId) throw metaErrorFrom(200, { error: { message: "Facebook didn't start the upload, try again" } });
  await p.onStarted?.(videoId);

  const up = await fetch(`https://rupload.facebook.com/video-upload/${graphVersion()}/${videoId}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${p.pageToken}`, file_url: p.videoUrl },
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  const upBody = (await up.json().catch(() => ({}))) as { error?: unknown };
  if (!up.ok || upBody.error) throw metaErrorFrom(up.status, upBody);

  await graphFetch(`/${p.pageId}/video_reels`, {
    token: p.pageToken,
    method: "POST",
    params: { upload_phase: "finish", video_id: videoId, video_state: "PUBLISHED", description: p.description },
    timeoutMs: PUBLISH_TIMEOUT_MS,
  });
  return { videoId, url: reelUrl(videoId) };
}

export const reelUrl = (videoId: string) => `https://www.facebook.com/reel/${videoId}`;

/** Did an earlier attempt's Reel actually go live (finish answered too late)? false on any doubt. */
export async function facebookReelPublished(videoId: string, pageToken: string): Promise<boolean> {
  try {
    const r = await graphFetch<{ status?: { publishing_phase?: { status?: string } } }>(`/${videoId}`, {
      token: pageToken,
      params: { fields: "status" },
    });
    return r.status?.publishing_phase?.status === "complete";
  } catch {
    return false;
  }
}
