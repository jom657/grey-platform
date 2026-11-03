import { isMetaConfigured } from "@/lib/meta/graph";
import { decryptPageToken, getMetaConnection, markMetaBroken } from "@/lib/meta/connection";
import { MetaError, META_BROKEN } from "@/lib/meta/errors";

export const NOT_CONNECTED = "Connect Facebook & Instagram in Blog settings first";

/** The client's usable Page connection, or null (not set up, pending Page pick, or broken). */
export async function usableMetaConnection(clientAccountId: string) {
  if (!isMetaConfigured()) return null;
  const c = await getMetaConnection(clientAccountId);
  return c?.pageId && c.pageTokenEnc && !c.lastError ? c : null;
}

/** Page id + token for publishing; throws the setup message when unusable. */
export async function pageCreds(clientAccountId: string) {
  const c = await getMetaConnection(clientAccountId);
  if (!c?.pageId || !c.pageTokenEnc) throw new Error(NOT_CONNECTED);
  if (c.lastError) throw new Error(META_BROKEN);
  return { connection: c, pageId: c.pageId, pageToken: decryptPageToken(c) };
}

/** A rejected token marks the connection "Reconnect Facebook"; every error is rethrown. */
export async function withMetaAuth<T>(connectionId: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof MetaError && e.kind === "AUTH") await markMetaBroken(connectionId);
    throw e;
  }
}
