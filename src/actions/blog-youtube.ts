"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isYoutubeUploadConfigured } from "@/lib/youtube/oauth";
import { channelMatchesSetting, deleteConnection, getConnection } from "@/lib/youtube/connection";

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
