// Read-only YouTube Data API v3: a client's latest uploads, so the blog writer
// can embed one of the client's own videos. Needs YOUTUBE_API_KEY (falls back to
// GOOGLE_API_KEY); without a key, or on any error, callers get an empty list.
// Quota: ~3 units per channel lookup (vs 100 for search). Cached 6h in-process.

export type YoutubeVideo = { youtubeId: string; title: string; publishedAt: string };

const API = "https://www.googleapis.com/youtube/v3";
const TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; videos: YoutubeVideo[] }>();

const apiKey = () => process.env.YOUTUBE_API_KEY || process.env.GOOGLE_API_KEY || null;
export const isYoutubeConfigured = () => !!apiKey();

/**
 * What the team typed → a lookup. Accepts a channel id (UC…), @handle, or a
 * youtube.com URL (/channel/UC…, /@handle, /c/name, /user/name).
 */
export function parseChannelInput(raw: string | null | undefined): { id: string } | { handle: string } | { username: string } | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (/^UC[\w-]{22}$/.test(v)) return { id: v };
  if (/^@[\w.-]{3,}$/.test(v)) return { handle: v };
  let path = v;
  try {
    const u = new URL(/^https?:\/\//.test(v) ? v : `https://${v}`);
    if (!/(^|\.)youtube\.com$/i.test(u.hostname)) return null;
    path = u.pathname;
  } catch {
    return null;
  }
  const seg = path.split("/").filter(Boolean);
  if (seg[0] === "channel" && /^UC[\w-]{22}$/.test(seg[1] ?? "")) return { id: seg[1] };
  if (seg[0]?.startsWith("@")) return { handle: seg[0] };
  if ((seg[0] === "c" || seg[0] === "user") && seg[1]) return { username: seg[1] };
  return null;
}

async function yt<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = apiKey();
  if (!key) throw new Error("YOUTUBE_API_KEY is not set");
  const qs = new URLSearchParams({ ...params, key });
  const res = await fetch(`${API}/${path}?${qs}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`YouTube API ${res.status}`);
  return (await res.json()) as T;
}

type ChannelsRes = { items?: { id: string; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] };
type PlaylistRes = {
  items?: { snippet?: { title?: string; publishedAt?: string; resourceId?: { videoId?: string } } }[];
};

/** The channel's latest public uploads (newest first), at most `max` (≤ 50). Throws on API errors. */
export async function listChannelVideos(input: string, max = 50): Promise<YoutubeVideo[]> {
  const parsed = parseChannelInput(input);
  if (!parsed) throw new Error("Not a YouTube channel link, @handle or channel id");
  const cacheKey = `${JSON.stringify(parsed)}:${max}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.videos;

  const by: Record<string, string> =
    "id" in parsed ? { id: parsed.id } : "handle" in parsed ? { forHandle: parsed.handle } : { forUsername: parsed.username };
  const ch = await yt<ChannelsRes>("channels", { part: "contentDetails", ...by });
  const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new Error("YouTube channel not found");
  const pl = await yt<PlaylistRes>("playlistItems", { part: "snippet", playlistId: uploads, maxResults: String(Math.min(50, max)) });
  const videos = (pl.items ?? [])
    .map((i) => ({
      youtubeId: i.snippet?.resourceId?.videoId ?? "",
      title: i.snippet?.title ?? "",
      publishedAt: i.snippet?.publishedAt ?? "",
    }))
    .filter((v) => /^[A-Za-z0-9_-]{11}$/.test(v.youtubeId) && v.title && !/^(private|deleted) video$/i.test(v.title));
  cache.set(cacheKey, { at: Date.now(), videos });
  return videos;
}
