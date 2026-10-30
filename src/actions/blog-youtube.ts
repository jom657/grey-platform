"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isYoutubeUploadConfigured } from "@/lib/youtube/oauth";
import { BROKEN_CONNECTION, channelMatchesSetting, deleteConnection, getConnection } from "@/lib/youtube/connection";
import { buildMetaFor, loadUploadInputs, uploadBlogVideo, type GateReason, type UploadResult } from "@/lib/youtube/upload";

type ActionResult = { ok: true } | { ok: false; error: string };

export type YoutubeConnectionView =
  | { configured: boolean; connected: false }
  | { configured: boolean; connected: true; channelTitle: string; channelThumb: string | null; broken: boolean; matchesSetting: boolean | null };

/** Blog settings → YouTube row. Never returns the token. */
export async function getYoutubeConnection(clientAccountId: string): Promise<YoutubeConnectionView> {
  await requireAdminOrManager();
  const configured = isYoutubeUploadConfigured();
  const c = await getConnection(clientAccountId);
  if (!c) return { configured, connected: false };
  const cfg = await prisma.blogAutomationConfig.findUnique({ where: { clientAccountId }, select: { youtubeChannel: true } });
  return {
    configured,
    connected: true,
    channelTitle: c.channelTitle,
    channelThumb: c.channelThumb,
    broken: !!c.lastError,
    matchesSetting: channelMatchesSetting(c, cfg?.youtubeChannel ?? null),
  };
}

export async function disconnectYoutube(clientAccountId: string): Promise<ActionResult> {
  const s = await requireAdminOrManager();
  if (s.role !== "ADMIN" && s.role !== "MANAGER") return { ok: false, error: "Only admins and managers can disconnect YouTube" };
  try {
    await deleteConnection(clientAccountId);
    revalidatePath("/tools/content");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type PostYoutubeView = {
  gate: { ok: true } | { ok: false; reason: GateReason };
  channelTitle: string | null;
  status: string | null;
  url: string | null;
  privacy: string | null;
  error: string | null;
  uploadedAt: Date | null;
  preview: { title: string; description: string } | null;
};

/** Post panel → Video card: can this Short go to YouTube, and what would it say. */
export async function getPostYoutube(postId: string): Promise<PostYoutubeView | null> {
  await requireAdminOrManager();
  const i = await loadUploadInputs(postId);
  if (!i) return null;
  const meta = i.gate.ok ? await buildMetaFor(i.post) : null;
  return {
    gate: i.gate,
    channelTitle: i.connection?.channelTitle ?? null,
    status: i.video?.youtubeStatus ?? null,
    url: i.video?.youtubeUrl ?? null,
    privacy: i.video?.youtubePrivacy ?? null,
    // An old "Reconnect YouTube" failure is moot once the connection works again.
    error: i.gate.ok && i.video?.youtubeError === BROKEN_CONNECTION ? null : (i.video?.youtubeError ?? null),
    uploadedAt: i.video?.youtubeUploadedAt ?? null,
    preview: meta ? { title: meta.title, description: meta.description } : null,
  };
}

/** The team's click is the approval; uploads never happen any other way. */
export async function uploadPostToYoutube(postId: string): Promise<UploadResult> {
  const s = await requireAdminOrManager();
  const r = await uploadBlogVideo(postId, s.userId);
  revalidatePath("/tools/content");
  return r;
}
