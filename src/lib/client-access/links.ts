// Secret per-client access links. The token is 32 random bytes (base64url). Only its sha256 hex is
// used for lookup; an encrypted copy (tokenEnc) lets the agency copy the link again later. The token
// is decrypted only in currentAccessLink, for agency-side actions, and never returned by a list.
// ClientAccessLink is a platform-only model (no tenantDb); callers authorize the agency first.
import { createHash, randomBytes } from "node:crypto";
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";

export function hashAccessToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function accessLinkUrl(token: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  return `${base}/access/${token}`;
}

/** Makes the client's one live link; any open link is revoked in the same transaction. */
export async function issueAccessLink(
  clientAccountId: string,
  agencyId: string,
  createdById: string,
): Promise<{ id: string; url: string }> {
  const token = randomBytes(32).toString("base64url");
  const link = await prisma.$transaction(async (tx) => {
    await tx.clientAccessLink.updateMany({
      where: { clientAccountId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return tx.clientAccessLink.create({
      data: { clientAccountId, agencyId, createdById, tokenHash: hashAccessToken(token), tokenEnc: encryptKey(token) },
      select: { id: true },
    });
  });
  return { id: link.id, url: accessLinkUrl(token) };
}

/** Null for an unknown or revoked link, an archived client, or a client that moved agency. */
export async function resolveAccessLink(
  token: string,
): Promise<{ linkId: string; clientAccountId: string; agencyId: string } | null> {
  if (!token || typeof token !== "string") return null;
  const link = await prisma.clientAccessLink.findUnique({
    where: { tokenHash: hashAccessToken(token) },
    select: {
      id: true, clientAccountId: true, agencyId: true, revokedAt: true,
      clientAccount: { select: { agencyId: true, status: true } },
    },
  });
  if (!link || link.revokedAt) return null;
  if (!link.clientAccount || link.clientAccount.status !== "ACTIVE" || link.clientAccount.agencyId !== link.agencyId) return null;
  await prisma.clientAccessLink.update({ where: { id: link.id }, data: { lastOpenedAt: new Date() } });
  return { linkId: link.id, clientAccountId: link.clientAccountId, agencyId: link.agencyId };
}

/** The client's open link with its URL rebuilt from the stored ciphertext (agency-side only). */
export async function currentAccessLink(
  agencyId: string,
  clientAccountId: string,
): Promise<{ id: string; url: string; createdAt: Date; lastOpenedAt: Date | null } | null> {
  const link = await prisma.clientAccessLink.findFirst({
    where: { agencyId, clientAccountId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, tokenEnc: true, createdAt: true, lastOpenedAt: true },
  });
  if (!link) return null;
  let token: string;
  try {
    token = decryptKey(link.tokenEnc);
  } catch {
    // An undecryptable copy (key rotated, corrupt row): no link, so the caller can issue a new one.
    // Logged by id only, never the token or its ciphertext.
    console.error(`[client-access] link ${link.id} could not be decrypted`);
    return null;
  }
  return { id: link.id, url: accessLinkUrl(token), createdAt: link.createdAt, lastOpenedAt: link.lastOpenedAt };
}

export async function revokeAccessLinks(agencyId: string, clientAccountId: string): Promise<void> {
  await prisma.clientAccessLink.updateMany({
    where: { agencyId, clientAccountId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Which of the agency's clients have an open link (the board's Access column): one query. */
export async function clientsWithOpenAccessLink(agencyId: string, clientIds: string[]): Promise<Set<string>> {
  if (!clientIds.length) return new Set();
  const rows = await prisma.clientAccessLink.findMany({
    where: { agencyId, clientAccountId: { in: clientIds }, revokedAt: null },
    select: { clientAccountId: true },
    distinct: ["clientAccountId"],
  });
  return new Set(rows.map((r) => r.clientAccountId));
}
