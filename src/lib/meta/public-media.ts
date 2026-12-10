// Short-lived signed URLs for files Meta downloads itself (Instagram needs a
// public video_url / image_url; Facebook Reels take the same URL as file_url).
// The token names exactly one file; the route serves nothing else.
import { createHmac, timingSafeEqual } from "crypto";
import { publicAppUrl } from "@/lib/app-url";

export type MediaKind = "video" | "image" | "social";

const TTL_MS = 60 * 60 * 1000;
const PURPOSE = "media";

const hmac = (payload: string) => createHmac("sha256", process.env.AUTH_SECRET ?? "").update(payload).digest("base64url");

/** `video` id = BlogVideo.id, `image` id = BlogPost.id (its featured image), `social` id = ClientSocialPost.id (its image). */
export function signMediaToken(p: { kind: MediaKind; id: string }, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ p: PURPOSE, k: p.kind, i: p.id, exp: now + TTL_MS })).toString("base64url");
  return `${payload}.${hmac(payload)}`;
}

export function verifyMediaToken(token: string, now = Date.now()): { kind: MediaKind; id: string } | null {
  const [payload, sig] = (token ?? "").split(".");
  if (!payload || !sig || !process.env.AUTH_SECRET) return null;
  const want = Buffer.from(hmac(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString()) as { p?: string; k?: string; i?: string; exp?: number };
    if (o.p !== PURPOSE || (o.k !== "video" && o.k !== "image" && o.k !== "social") || !o.i || typeof o.exp !== "number" || o.exp < now) return null;
    return { kind: o.k, id: o.i };
  } catch {
    return null;
  }
}

/** Throws on localhost / non-https: Meta can't reach it. */
export function publicMediaUrl(kind: MediaKind, id: string): string {
  return `${publicAppUrl().replace(/\/+$/, "")}/api/blog/public-media/${signMediaToken({ kind, id })}`;
}
