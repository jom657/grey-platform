// Per-client SocialConnection rows: save after sign-in, pick a target, keep the
// access token fresh, mark broken, disconnect. Tokens never leave this module
// unencrypted except as the return value of freshAccessToken.
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import { getAgencyForClient } from "@/lib/agencies/agency";
import { SocialError } from "./http";
import { appCreds } from "./providers";
import type { SocialAccount, SocialProvider, SocialTarget, TokenSet } from "./types";

/** Refresh this long before the access token runs out. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/**
 * These are Magnet's own developer apps. A white-label agency's client never
 * goes through our logins (CLAUDE.md, white-label rule 1), so it can't connect
 * or publish here until the agency has its own app.
 */
export const WHITE_LABEL_REFUSAL = "This client belongs to a white-label agency. Post from the agency's own account instead.";

export async function isWhiteLabelClient(clientAccountId: string): Promise<boolean> {
  const agency = await getAgencyForClient(clientAccountId).catch(() => null);
  return agency?.kind === "WHITE_LABEL";
}

export function getSocialConnection(clientAccountId: string, provider: string) {
  return prisma.socialConnection.findUnique({ where: { clientAccountId_provider: { clientAccountId, provider } } });
}

const expiry = (t: TokenSet) => (t.expiresIn ? new Date(Date.now() + t.expiresIn * 1000) : null);

/** After sign-in: store the login; save the target at once when there's exactly one. */
export async function saveSocialLogin(
  p: SocialProvider,
  clientAccountId: string,
  userId: string,
  tokens: TokenSet,
  account: SocialAccount,
  targets: SocialTarget[]
): Promise<"connected" | "pick"> {
  const only = targets.length === 1 ? targets[0] : null;
  const data = {
    accountId: account.id,
    accountName: account.name,
    targetId: only?.id ?? null,
    targetName: only?.name ?? null,
    targetUrl: only?.url ?? null,
    accessTokenEnc: encryptKey(tokens.accessToken),
    refreshTokenEnc: tokens.refreshToken ? encryptKey(tokens.refreshToken) : null,
    expiresAt: expiry(tokens),
    connectedById: userId,
    connectedAt: new Date(),
    lastError: null,
  };
  await prisma.socialConnection.upsert({
    where: { clientAccountId_provider: { clientAccountId, provider: p.id } },
    create: { clientAccountId, provider: p.id, ...data },
    update: data,
  });
  return only ? "connected" : "pick";
}

type Row = NonNullable<Awaited<ReturnType<typeof getSocialConnection>>>;

/** A usable access token, refreshed (and saved) when it's about to expire. */
export async function freshAccessToken(p: SocialProvider, c: Row): Promise<string> {
  const soon = c.expiresAt && c.expiresAt.getTime() - Date.now() < REFRESH_MARGIN_MS;
  if (!soon) return decryptKey(c.accessTokenEnc);
  const creds = appCreds(p);
  if (!p.refresh || !c.refreshTokenEnc || !creds) throw new SocialError("AUTH", 401, `Reconnect ${p.label}`);
  const t = await p.refresh({ creds, refreshToken: decryptKey(c.refreshTokenEnc) });
  await prisma.socialConnection.update({
    where: { id: c.id },
    data: {
      accessTokenEnc: encryptKey(t.accessToken),
      // Some providers rotate the refresh token, others keep the old one.
      ...(t.refreshToken ? { refreshTokenEnc: encryptKey(t.refreshToken) } : {}),
      expiresAt: expiry(t),
    },
  });
  return t.accessToken;
}

/** While the team still has to pick: where posts could go. */
export async function pendingTargets(p: SocialProvider, clientAccountId: string): Promise<SocialTarget[]> {
  const c = await getSocialConnection(clientAccountId, p.id);
  if (!c || !c.accountId) return [];
  const token = await freshAccessToken(p, c);
  return p.targets(token, { id: c.accountId, name: c.accountName ?? "" }, { accessToken: token });
}

export async function pickSocialTarget(p: SocialProvider, clientAccountId: string, targetId: string): Promise<boolean> {
  const t = (await pendingTargets(p, clientAccountId)).find((x) => x.id === targetId);
  if (!t) return false;
  await prisma.socialConnection.update({
    where: { clientAccountId_provider: { clientAccountId, provider: p.id } },
    data: { targetId: t.id, targetName: t.name, targetUrl: t.url ?? null, lastError: null },
  });
  return true;
}

export async function markSocialBroken(id: string, label: string): Promise<void> {
  await prisma.socialConnection.update({ where: { id }, data: { lastError: `Reconnect ${label}` } });
}

/** Deletes this client's connection only; never revokes the app for the person (other clients may use the same login). */
export async function deleteSocialConnection(clientAccountId: string, provider: string): Promise<void> {
  await prisma.socialConnection.deleteMany({ where: { clientAccountId, provider } });
}
