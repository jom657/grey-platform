"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { generateMuseToken } from "@/lib/muse/token";

// Key management for the Muse connector. ADMIN/MANAGER only: a key gives a
// client's Muse read access to everything on the project except credentials.

const ROTATE_GRACE_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_KEYS = 5;

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function requireKeyAdmin(projectId: string): Promise<{ userId: string; whiteLabel: boolean } | { error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Not signed in" };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") return { error: "Only admins and managers can manage Muse keys" };
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, clientAccount: { select: { agency: { select: { kind: true } } } } },
  });
  if (!project) return { error: "Project not found" };
  return { userId: session.user.id, whiteLabel: project.clientAccount?.agency.kind === "WHITE_LABEL" };
}

// Muse is branded as ours ("MagBot"), so white-label clients never get a key.
const WHITE_LABEL_MUSE = "White label clients can't use the Muse connector";

export type MuseKeyRow = {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  createdBy: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type MuseActivityRow = {
  id: string;
  method: string;
  path: string;
  status: number;
  createdAt: string;
};

export async function listMuseKeys(
  projectId: string
): Promise<Result<{ keys: MuseKeyRow[]; activity: MuseActivityRow[]; openApiUrl: string }>> {
  const gate = await requireKeyAdmin(projectId);
  if ("error" in gate) return { ok: false, error: gate.error };

  const [keys, activity] = await Promise.all([
    prisma.museKey.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdBy: { select: { name: true } },
      },
    }),
    prisma.museAuditLog.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, method: true, path: true, status: true, createdAt: true },
    }),
  ]);

  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  return {
    ok: true,
    data: {
      keys: keys.map((k) => ({
        id: k.id,
        name: k.name,
        tokenPrefix: k.tokenPrefix,
        createdAt: k.createdAt.toISOString(),
        createdBy: k.createdBy.name,
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        expiresAt: k.expiresAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
      })),
      activity: activity.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      openApiUrl: `${base}/api/muse/v1/openapi.json`,
    },
  };
}

async function activeKeyCount(projectId: string): Promise<number> {
  return prisma.museKey.count({
    where: { projectId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
  });
}

/** Returns the full token ONCE. It is never readable again. */
export async function createMuseKey(projectId: string, name: string): Promise<Result<{ token: string }>> {
  const gate = await requireKeyAdmin(projectId);
  if ("error" in gate) return { ok: false, error: gate.error };
  if (gate.whiteLabel) return { ok: false, error: WHITE_LABEL_MUSE };
  const label = name.trim().slice(0, 80) || "Client Muse";
  if ((await activeKeyCount(projectId)) >= MAX_ACTIVE_KEYS) {
    return { ok: false, error: `This client already has ${MAX_ACTIVE_KEYS} active keys. Revoke one first.` };
  }
  const { token, hash, prefix } = generateMuseToken();
  await prisma.museKey.create({
    data: { projectId, name: label, tokenHash: hash, tokenPrefix: prefix, createdById: gate.userId },
  });
  return { ok: true, data: { token } };
}

export async function revokeMuseKey(projectId: string, keyId: string): Promise<Result<null>> {
  const gate = await requireKeyAdmin(projectId);
  if ("error" in gate) return { ok: false, error: gate.error };
  const res = await prisma.museKey.updateMany({
    where: { id: keyId, projectId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (res.count === 0) return { ok: false, error: "Key not found or already revoked" };
  return { ok: true, data: null };
}

/** New key now; the old one keeps working for 24 hours so the Muse can be updated. */
export async function rotateMuseKey(projectId: string, keyId: string): Promise<Result<{ token: string }>> {
  const gate = await requireKeyAdmin(projectId);
  if ("error" in gate) return { ok: false, error: gate.error };
  if (gate.whiteLabel) return { ok: false, error: WHITE_LABEL_MUSE };
  const old = await prisma.museKey.findFirst({
    where: { id: keyId, projectId, revokedAt: null },
    select: { id: true, name: true, expiresAt: true },
  });
  if (!old || (old.expiresAt && old.expiresAt <= new Date())) return { ok: false, error: "Key not found or no longer active" };

  const { token, hash, prefix } = generateMuseToken();
  const graceEnd = new Date(Date.now() + ROTATE_GRACE_MS);
  await prisma.$transaction([
    prisma.museKey.update({
      where: { id: old.id },
      data: { expiresAt: old.expiresAt && old.expiresAt < graceEnd ? old.expiresAt : graceEnd },
    }),
    prisma.museKey.create({
      data: { projectId, name: old.name, tokenHash: hash, tokenPrefix: prefix, createdById: gate.userId },
    }),
  ]);
  return { ok: true, data: { token } };
}
