"use server";

import { revalidatePath } from "next/cache";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isMetaConfigured } from "@/lib/meta/graph";
import { deleteMetaConnection, getMetaConnection, pendingPages, saveMetaPage } from "@/lib/meta/connection";
import {
  captionsFor,
  gateFor,
  loadShareInputs,
  reconcileInstagramShares,
  REEL_CHANNELS,
  shareReel,
  type ReelChannel,
  type ShareGateReason,
  type ShareResult,
} from "@/lib/meta/share";

type ActionResult = { ok: true } | { ok: false; error: string };

const isManager = (role: string) => role === "ADMIN" || role === "MANAGER";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type MetaConnectionView = { configured: boolean } & (
  | { state: "none" }
  | { state: "pick"; pages: { id: string; name: string; picture: string | null; igUsername: string | null }[] }
  | { state: "connected"; pageName: string; pagePicture: string | null; igUsername: string | null; broken: boolean }
);

/** Blog settings → Facebook & Instagram row. Never returns a token. */
export async function getMetaConnectionView(clientAccountId: string): Promise<MetaConnectionView> {
  await requireAdminOrManager();
  const configured = isMetaConfigured();
  const c = await getMetaConnection(clientAccountId);
  if (!c) return { configured, state: "none" };
  if (!c.pageId) {
    const pages = await pendingPages(clientAccountId).catch(() => []);
    if (!pages.length) return { configured, state: "none" };
    return {
      configured,
      state: "pick",
      pages: pages.map((p) => ({ id: p.id, name: p.name, picture: p.picture, igUsername: p.igUsername })),
    };
  }
  return {
    configured,
    state: "connected",
    pageName: c.pageName ?? c.pageId,
    pagePicture: c.pagePicture,
    igUsername: c.igUsername,
    broken: !!c.lastError,
  };
}

export async function pickMetaPage(clientAccountId: string, pageId: string): Promise<ActionResult> {
  const s = await requireAdminOrManager();
  if (!isManager(s.role)) return { ok: false, error: "Only admins and managers can connect Facebook" };
  try {
    const page = (await pendingPages(clientAccountId)).find((p) => p.id === pageId);
    if (!page) return { ok: false, error: "That Page isn't in the list anymore. Connect Facebook again." };
    await saveMetaPage(clientAccountId, s.userId, page);
    revalidatePath("/tools/content");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function disconnectMeta(clientAccountId: string): Promise<ActionResult> {
  const s = await requireAdminOrManager();
  if (!isManager(s.role)) return { ok: false, error: "Only admins and managers can disconnect Facebook" };
  try {
    await deleteMetaConnection(clientAccountId);
    revalidatePath("/tools/content");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export type PostReelView = {
  channel: ReelChannel;
  gate: { ok: true } | { ok: false; reason: ShareGateReason };
  accountName: string | null;
  status: string | null;
  url: string | null;
  error: string | null;
  sharedAt: Date | null;
  preview: string | null;
};

/** Post panel → Video card: can this Short go out as a Reel, and what would it say. */
export async function getPostReelShares(postId: string): Promise<PostReelView[] | null> {
  await requireAdminOrManager();
  try {
    await reconcileInstagramShares(postId);
  } catch (e) {
    console.error("[meta] reconciling Instagram shares failed:", e);
  }
  const i = await loadShareInputs(postId);
  if (!i) return null;
  const gates = REEL_CHANNELS.map((ch) => gateFor(i, ch));
  const captions = gates.some((g) => g.ok) ? await captionsFor(i.post) : null;
  return REEL_CHANNELS.map((channel, n) => {
    const s = i.shares[channel];
    const gate = gates[n];
    const accountName =
      channel === "FACEBOOK" ? (i.connection?.pageName ?? null) : i.connection?.igUsername ? `@${i.connection.igUsername}` : null;
    return {
      channel,
      gate,
      accountName,
      status: s?.status ?? null,
      url: s?.url ?? null,
      error: s?.error ?? null,
      sharedAt: s?.sharedAt ?? null,
      preview: gate.ok && captions ? (channel === "FACEBOOK" ? captions.facebook : captions.instagram) : null,
    };
  });
}

/** The team's click is the approval; Reels never go out any other way. */
export async function sharePostReel(postId: string, channel: ReelChannel): Promise<ShareResult> {
  const s = await requireAdminOrManager();
  const r = await shareReel(postId, channel, s.userId);
  revalidatePath("/tools/content");
  return r;
}
