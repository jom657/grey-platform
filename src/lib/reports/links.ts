// Secret client report links. The token is 32 random bytes (base64url) hashed (sha256 hex) for lookup
// and kept AES-GCM encrypted (tokenEnc) so the agency can copy its standing link again.
// ClientReportLink is a platform-only model (no tenantDb); callers authorize the agency first.
import { createHash, randomBytes } from "node:crypto";
import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";

export function hashReportToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export const ROTATION_GRACE_DAYS = 30;
const DAY_MS = 86_400_000;

export function reportUrl(token: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  return `${base}/r/${token}`;
}

// The prisma client or an open transaction: the link helpers run in either.
type LinkDb = Pick<Prisma.TransactionClient, "clientReportLink">;

// The standing link: no expiry, token kept encrypted (tokenEnc) so the agency can copy it again.
export async function issueReportLink(
  clientAccountId: string,
  agencyId: string,
  createdById: string,
  db: LinkDb = prisma,
  expiresAt: Date | null = null,
): Promise<{ id: string; url: string }> {
  const token = randomBytes(32).toString("base64url");
  const link = await db.clientReportLink.create({
    data: { clientAccountId, agencyId, createdById, expiresAt, tokenHash: hashReportToken(token), tokenEnc: encryptKey(token) },
    select: { id: true },
  });
  return { id: link.id, url: reportUrl(token) };
}

/** The client's current standing link: newest active row that still has its encrypted token. */
export async function currentReportLink(
  agencyId: string,
  clientAccountId: string,
  db: LinkDb = prisma,
): Promise<{ id: string; url: string; createdAt: Date } | null> {
  const row = await db.clientReportLink.findFirst({
    where: { agencyId, clientAccountId, tokenEnc: { not: null }, revokedAt: null, expiresAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, tokenEnc: true, createdAt: true },
  });
  if (!row?.tokenEnc) return null;
  try {
    return { id: row.id, url: reportUrl(decryptKey(row.tokenEnc)), createdAt: row.createdAt };
  } catch {
    console.error(`[report-links] could not decrypt the token of link ${row.id}`);
    return null;
  }
}

/** After a new link: every other live link of the client stops working in 30 days (never extended). */
export async function expireOtherLinks(
  agencyId: string,
  clientAccountId: string,
  keepId: string,
  now: Date = new Date(),
  db: LinkDb = prisma,
): Promise<number> {
  const until = new Date(now.getTime() + ROTATION_GRACE_DAYS * DAY_MS);
  const res = await db.clientReportLink.updateMany({
    where: {
      agencyId,
      clientAccountId,
      id: { not: keepId },
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: until } }],
    },
    data: { expiresAt: until },
  });
  return res.count;
}

// ---- Serialized per client --------------------------------------------------------------------
// "Is there a link? If not, make one and end the others" must not interleave with itself or with a
// rotation: two staff copying at once would otherwise put a 30-day end on a link that may already be
// out. Each sequence runs in one transaction holding a per-client advisory lock, so the second caller
// waits, re-reads, and gets the link the first one made.
async function lockClientLinks(tx: Prisma.TransactionClient, clientAccountId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`report-link:${clientAccountId}`}))::text`;
}

/** The current standing link, or a new one (the others then end in 30 days). */
export async function ensureCurrentReportLink(
  agencyId: string,
  clientAccountId: string,
  createdById: string,
  now: Date = new Date(),
): Promise<{ id: string; url: string; created: boolean }> {
  return prisma.$transaction(async (tx) => {
    await lockClientLinks(tx, clientAccountId);
    const current = await currentReportLink(agencyId, clientAccountId, tx);
    if (current) return { id: current.id, url: current.url, created: false };
    const link = await issueReportLink(clientAccountId, agencyId, createdById, tx);
    await expireOtherLinks(agencyId, clientAccountId, link.id, now, tx);
    return { ...link, created: true };
  });
}

/** A new standing link; every other live link of the client ends in 30 days. */
export async function rotateReportLinkLocked(
  agencyId: string,
  clientAccountId: string,
  createdById: string,
  now: Date = new Date(),
): Promise<{ id: string; url: string }> {
  return prisma.$transaction(async (tx) => {
    await lockClientLinks(tx, clientAccountId);
    const link = await issueReportLink(clientAccountId, agencyId, createdById, tx);
    await expireOtherLinks(agencyId, clientAccountId, link.id, now, tx);
    return link;
  });
}

/**
 * The monthly email's link, issued before the send. It is not the standing link yet (it ends in 30
 * days), so a copy made while the email is going out doesn't hand out a link a failed send revokes.
 */
export async function issuePendingSendLink(
  clientAccountId: string,
  agencyId: string,
  createdById: string,
  now: Date = new Date(),
): Promise<{ id: string; url: string }> {
  return issueReportLink(clientAccountId, agencyId, createdById, prisma, new Date(now.getTime() + ROTATION_GRACE_DAYS * DAY_MS));
}

/**
 * Once the email is out: the send's link becomes a standing link, and only links made before it end
 * in 30 days. A link someone made or rotated while the email was going out is newer and stays.
 */
export async function activateSentLink(
  agencyId: string,
  clientAccountId: string,
  linkId: string,
  now: Date = new Date(),
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await lockClientLinks(tx, clientAccountId);
    const keep = await tx.clientReportLink.findUnique({ where: { id: linkId }, select: { createdAt: true, agencyId: true, clientAccountId: true, revokedAt: true } });
    if (!keep || keep.agencyId !== agencyId || keep.clientAccountId !== clientAccountId || keep.revokedAt) return 0;
    await tx.clientReportLink.updateMany({ where: { id: linkId }, data: { expiresAt: null } });
    const until = new Date(now.getTime() + ROTATION_GRACE_DAYS * DAY_MS);
    const res = await tx.clientReportLink.updateMany({
      where: {
        agencyId,
        clientAccountId,
        id: { not: linkId },
        createdAt: { lt: keep.createdAt },
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: until } }],
      },
      data: { expiresAt: until },
    });
    return res.count;
  });
}

export async function resolveReportLink(token: string, now: Date = new Date()): Promise<{ clientAccountId: string; agencyId: string } | null> {
  if (!token || typeof token !== "string") return null;
  const link = await prisma.clientReportLink.findUnique({
    where: { tokenHash: hashReportToken(token) },
    select: { clientAccountId: true, agencyId: true, expiresAt: true, revokedAt: true },
  });
  if (!link || link.revokedAt) return null;
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return null;
  return { clientAccountId: link.clientAccountId, agencyId: link.agencyId };
}

/** The client's links within one agency (defence in depth: callers check ownership first). */
export async function listReportLinks(
  agencyId: string,
  clientAccountId: string,
): Promise<{ id: string; createdAt: Date; expiresAt: Date | null; revokedAt: Date | null }[]> {
  return prisma.clientReportLink.findMany({
    where: { agencyId, clientAccountId },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, expiresAt: true, revokedAt: true },
  });
}

export async function getReportLinkOwner(linkId: string): Promise<{ agencyId: string; clientAccountId: string } | null> {
  return prisma.clientReportLink.findUnique({ where: { id: linkId }, select: { agencyId: true, clientAccountId: true } });
}

export async function revokeReportLinkById(linkId: string, now: Date = new Date()): Promise<void> {
  await prisma.clientReportLink.updateMany({ where: { id: linkId, revokedAt: null }, data: { revokedAt: now } });
}

// Serializable rows for the panel; "expired" is decided on the server so the client stays pure.
export function toLinkRows(rows: { id: string; createdAt: Date; expiresAt: Date | null; revokedAt: Date | null }[], now: Date = new Date()) {
  return rows.map((l) => ({
    id: l.id,
    createdAt: l.createdAt.toISOString(),
    expiresAt: l.expiresAt?.toISOString() ?? null,
    revokedAt: l.revokedAt?.toISOString() ?? null,
    expired: !l.revokedAt && !!l.expiresAt && l.expiresAt.getTime() <= now.getTime(),
  }));
}
