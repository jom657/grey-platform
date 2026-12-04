// Secret client report links. The token is 32 random bytes (base64url) shown once when the link
// is made; only its sha256 hex is stored, so a database read can't recover a working link.
// ClientReportLink is a platform-only model (no tenantDb); callers authorize the agency first.
import { createHash, randomBytes } from "node:crypto";
import prisma from "@/lib/prisma";

export function hashReportToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueReportLink(
  clientAccountId: string,
  agencyId: string,
  createdById: string,
  expiresAt: Date | null,
): Promise<{ id: string; url: string }> {
  const token = randomBytes(32).toString("base64url");
  const link = await prisma.clientReportLink.create({
    data: { clientAccountId, agencyId, createdById, expiresAt, tokenHash: hashReportToken(token) },
    select: { id: true },
  });
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  return { id: link.id, url: `${base}/r/${token}` };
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
