// A client's connected Facebook Page (one per client) and its Instagram account.
// Tokens never leave this module unencrypted except through decryptPageToken.
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import { META_BROKEN } from "@/lib/meta/errors";
import { listPages, type MetaPage } from "@/lib/meta/oauth";

export function getMetaConnection(clientAccountId: string) {
  return prisma.metaConnection.findUnique({ where: { clientAccountId } });
}

/** Several Pages: keep the long-lived user token until the team picks one in Blog settings. */
export async function savePendingUserToken(clientAccountId: string, userId: string, userToken: string): Promise<void> {
  const data = {
    pageId: null,
    pageName: null,
    pagePicture: null,
    pageTokenEnc: null,
    igUserId: null,
    igUsername: null,
    userTokenEnc: encryptKey(userToken),
    connectedById: userId,
    connectedAt: new Date(),
    lastError: null,
  };
  await prisma.metaConnection.upsert({ where: { clientAccountId }, create: { clientAccountId, ...data }, update: data });
}

export async function saveMetaPage(clientAccountId: string, userId: string, page: MetaPage): Promise<void> {
  const data = {
    pageId: page.id,
    pageName: page.name,
    pagePicture: page.picture,
    pageTokenEnc: encryptKey(page.accessToken),
    igUserId: page.igUserId,
    igUsername: page.igUsername,
    userTokenEnc: null,
    connectedById: userId,
    connectedAt: new Date(),
    lastError: null,
  };
  await prisma.metaConnection.upsert({ where: { clientAccountId }, create: { clientAccountId, ...data }, update: data });
}

/** The Pages to pick from while a connection is pending; [] when nothing is pending. */
export async function pendingPages(clientAccountId: string): Promise<MetaPage[]> {
  const c = await getMetaConnection(clientAccountId);
  if (!c?.userTokenEnc) return [];
  return listPages(decryptKey(c.userTokenEnc));
}

export function decryptPageToken(c: { pageTokenEnc: string | null }): string {
  if (!c.pageTokenEnc) throw new Error("Pick the client's Page in Blog settings first");
  return decryptKey(c.pageTokenEnc);
}

export async function markMetaBroken(id: string): Promise<void> {
  await prisma.metaConnection.update({ where: { id }, data: { lastError: META_BROKEN } });
}

/**
 * Deletes this client's connection only. Never revokes the app at the user level
 * (DELETE /me/permissions): one team member's login usually connects many
 * clients, and a revoke would break every one of them.
 */
export async function deleteMetaConnection(clientAccountId: string): Promise<void> {
  const c = await getMetaConnection(clientAccountId);
  if (!c) return;
  await prisma.metaConnection.delete({ where: { clientAccountId } });
}
