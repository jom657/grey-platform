// Team-only agent keys (team agent MCP, Task 2). A key lets our own agents work on any agency's
// clients (or on the agencies named in `agencyIds`). Only the sha256 of the key is stored; the key
// itself is returned once by createTeamKey and is never logged.
import { createHash, randomBytes } from "node:crypto";
import prisma from "@/lib/prisma";

export const TEAM_KEY_PREFIX = "tmk_";

export type TeamKey = { id: string; name: string; agencyIds: string[]; createdById: string };

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Make a key: "tmk_" + 32 random bytes (base64url). The key is returned once, only its hash is stored. */
export async function createTeamKey(name: string, agencyIds: string[], createdById: string): Promise<{ id: string; key: string }> {
  const key = TEAM_KEY_PREFIX + randomBytes(32).toString("base64url");
  const row = await prisma.teamAgentKey.create({
    data: { name, keyHash: hashKey(key), agencyIds, createdById },
    select: { id: true },
  });
  return { id: row.id, key };
}

/** Revokes a key. Revoking again succeeds and keeps the first revokedAt; an unknown id throws. */
export async function revokeTeamKey(id: string): Promise<void> {
  const res = await prisma.teamAgentKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (res.count === 1) return;
  const row = await prisma.teamAgentKey.findUnique({ where: { id }, select: { id: true } });
  if (!row) throw new Error("Team key not found");
}

/** Whether a key exists and isn't revoked (an upload link made by a revoked key is dead). */
export async function teamKeyActive(id: string): Promise<boolean> {
  const row = await prisma.teamAgentKey.findUnique({ where: { id }, select: { revokedAt: true } });
  return !!row && row.revokedAt === null;
}

/** The key behind an `Authorization: Bearer tmk_...` header, or null (missing, malformed, unknown, revoked). */
export async function verifyTeamKey(authorization: string | null): Promise<TeamKey | null> {
  if (!authorization) return null;
  const match = /^bearer\s+(\S+)$/i.exec(authorization.trim());
  const token = match?.[1];
  if (!token || !token.startsWith(TEAM_KEY_PREFIX)) return null;
  const row = await prisma.teamAgentKey.findUnique({ where: { keyHash: hashKey(token) } });
  if (!row || row.revokedAt) return null;
  // Fire and forget: a failed stamp never reaches the caller.
  try {
    void Promise.resolve(prisma.teamAgentKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })).catch(() => {});
  } catch {
    /* ignore */
  }
  return { id: row.id, name: row.name, agencyIds: row.agencyIds, createdById: row.createdById };
}

export async function listTeamKeys(): Promise<
  { id: string; name: string; agencyIds: string[]; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }[]
> {
  const rows = await prisma.teamAgentKey.findMany({ orderBy: { createdAt: "desc" } });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    agencyIds: r.agencyIds,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    revokedAt: r.revokedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}
