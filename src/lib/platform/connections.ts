// The platform's grey account (info@team.marketing): the fallback for every
// agency that hasn't connected its own login (spec §6.5). One row per service.
// Secrets are encrypted like AgencyConnection's and never leave this module
// except to the token helpers in ./google.ts.
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";

export type PlatformService = "GOOGLE";

/**
 * The grey account is missing, broken or not set up. Callers stop here: the
 * next step down would be Magnet's own login, which agency work never uses.
 */
export class PlatformConnectionError extends Error {
  constructor(
    public service: PlatformService,
    reason = "not connected",
  ) {
    super(`The platform ${service} account is ${reason}`);
    this.name = "PlatformConnectionError";
  }
}

export async function savePlatformConnection(
  service: PlatformService,
  secrets: { refreshToken: string },
  accountEmail: string,
): Promise<void> {
  const secretsEnc = encryptKey(JSON.stringify(secrets));
  await prisma.platformConnection.upsert({
    where: { service },
    create: { service, secretsEnc, accountEmail },
    update: { secretsEnc, accountEmail, status: "CONNECTED", lastError: null },
  });
}

/** The secrets, or null unless the row is CONNECTED. */
export async function getPlatformConnection(
  service: PlatformService,
): Promise<{ refreshToken: string; accountEmail: string | null } | null> {
  const row = await prisma.platformConnection.findUnique({
    where: { service },
    select: { status: true, secretsEnc: true, accountEmail: true },
  });
  if (!row || row.status !== "CONNECTED") return null;
  const { refreshToken } = JSON.parse(decryptKey(row.secretsEnc)) as { refreshToken?: string };
  if (!refreshToken) return null;
  return { refreshToken, accountEmail: row.accountEmail };
}

/** True when this changed the state, so callers alert only once. */
export async function markPlatformConnectionBroken(service: PlatformService, error: string): Promise<boolean> {
  const { count } = await prisma.platformConnection.updateMany({
    where: { service, status: "CONNECTED" },
    data: { status: "BROKEN", lastError: error },
  });
  return count > 0;
}

export async function deletePlatformConnection(service: PlatformService): Promise<void> {
  await prisma.platformConnection.deleteMany({ where: { service } });
}

/** For display. Never selects the secrets. */
export async function platformConnectionStatus(service: PlatformService) {
  return prisma.platformConnection.findUnique({
    where: { service },
    select: { accountEmail: true, status: true, lastError: true, updatedAt: true },
  });
}
