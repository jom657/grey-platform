"use server";

import { revalidatePath } from "next/cache";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { allSocialProviders, appCreds, getSocialProvider } from "@/lib/social/providers";
import {
  deleteSocialConnection,
  getSocialConnection,
  isWhiteLabelClient,
  pendingTargets,
  pickSocialTarget,
} from "@/lib/social/connection";
import type { SocialProviderId } from "@/lib/social/types";

type ActionResult = { ok: true } | { ok: false; error: string };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type SocialConnectionView = {
  provider: SocialProviderId;
  label: string;
  targetNoun: string;
  configured: boolean;
} & (
  | { state: "white_label" }
  | { state: "none" }
  | { state: "pick"; accountName: string | null; targets: { id: string; name: string; url: string | null }[] }
  | { state: "connected"; accountName: string | null; targetName: string; targetUrl: string | null; broken: boolean }
);

/** Blog settings → one row per provider. Never returns a token. */
export async function getSocialConnectionViews(clientAccountId: string): Promise<SocialConnectionView[]> {
  await requireAdminOrManager(); // any team role (blocks CLIENT)
  const whiteLabel = await isWhiteLabelClient(clientAccountId);
  return Promise.all(
    allSocialProviders().map(async (p): Promise<SocialConnectionView> => {
      const base = { provider: p.id, label: p.label, targetNoun: p.targetNoun, configured: !!appCreds(p) };
      if (whiteLabel) return { ...base, state: "white_label" };
      const c = await getSocialConnection(clientAccountId, p.id);
      if (!c) return { ...base, state: "none" };
      if (!c.targetId) {
        const targets = await pendingTargets(p, clientAccountId).catch(() => []);
        if (!targets.length) return { ...base, state: "none" };
        return { ...base, state: "pick", accountName: c.accountName, targets: targets.map((t) => ({ id: t.id, name: t.name, url: t.url ?? null })) };
      }
      return {
        ...base,
        state: "connected",
        accountName: c.accountName,
        targetName: c.targetName ?? c.targetId,
        targetUrl: c.targetUrl,
        broken: !!c.lastError,
      };
    })
  );
}

export async function pickSocialConnectionTarget(clientAccountId: string, provider: string, targetId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const p = getSocialProvider(provider);
  if (!p) return { ok: false, error: "Unknown account type" };
  try {
    if (await isWhiteLabelClient(clientAccountId)) return { ok: false, error: "White-label clients can't use Magnet's apps" };
    if (!(await pickSocialTarget(p, clientAccountId, targetId))) return { ok: false, error: `That ${p.targetNoun} isn't in the list anymore. Connect ${p.label} again.` };
    revalidatePath("/tools/content");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function disconnectSocial(clientAccountId: string, provider: string): Promise<ActionResult> {
  await requireAdminOrManager();
  if (!getSocialProvider(provider)) return { ok: false, error: "Unknown account type" };
  try {
    await deleteSocialConnection(clientAccountId, provider);
    revalidatePath("/tools/content");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}
