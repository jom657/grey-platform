// A client's connected YouTube channel (one per client). The refresh token never
// leaves this module unencrypted.
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import { parseChannelInput } from "@/lib/youtube/channel";
import { forgetAccessToken, revokeToken } from "@/lib/youtube/oauth";

export type YoutubeChannelInfo = { channelId: string; channelTitle: string; channelThumb: string | null; channelHandle: string | null };

export const BROKEN_CONNECTION = "Reconnect YouTube";

export async function fetchMyChannel(accessToken: string): Promise<YoutubeChannelInfo> {
  const res = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`YouTube API ${res.status}`);
  const body = (await res.json()) as {
    items?: { id: string; snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } }[];
  };
  const ch = body.items?.[0];
  if (!ch) throw new Error("This Google account has no YouTube channel");
  return {
    channelId: ch.id,
    channelTitle: ch.snippet?.title ?? ch.id,
    channelThumb: ch.snippet?.thumbnails?.default?.url ?? null,
    channelHandle: ch.snippet?.customUrl ?? null,
  };
}

export async function saveConnection(clientAccountId: string, userId: string, refreshToken: string, ch: YoutubeChannelInfo): Promise<void> {
  const data = { ...ch, refreshTokenEnc: encryptKey(refreshToken), connectedById: userId, connectedAt: new Date(), lastError: null };
  const row = await prisma.youtubeConnection.upsert({ where: { clientAccountId }, create: { clientAccountId, ...data }, update: data });
  // Same row id after a reconnect: never reuse the previous account's access token.
  if (row?.id) forgetAccessToken(row.id);
}

export function getConnection(clientAccountId: string) {
  return prisma.youtubeConnection.findUnique({ where: { clientAccountId } });
}

export async function markConnectionBroken(id: string): Promise<void> {
  forgetAccessToken(id);
  await prisma.youtubeConnection.update({ where: { id }, data: { lastError: BROKEN_CONNECTION } });
}

export async function deleteConnection(clientAccountId: string): Promise<void> {
  const c = await getConnection(clientAccountId);
  if (!c) return;
  try {
    await revokeToken(decryptKey(c.refreshTokenEnc));
  } catch {
    // undecryptable token: still delete
  }
  forgetAccessToken(c.id);
  await prisma.youtubeConnection.delete({ where: { clientAccountId } });
}

/** Is the connected channel the one typed in Blog settings? null = can't tell. */
export function channelMatchesSetting(ch: Pick<YoutubeChannelInfo, "channelId" | "channelHandle">, setting: string | null): boolean | null {
  const p = parseChannelInput(setting);
  if (!p) return null;
  if ("id" in p) return p.id === ch.channelId;
  if ("handle" in p) {
    if (!ch.channelHandle) return null;
    const norm = (h: string) => h.replace(/^@/, "").toLowerCase();
    return norm(p.handle) === norm(ch.channelHandle);
  }
  return null;
}
