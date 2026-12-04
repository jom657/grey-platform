// The platform's grey account (info@team.marketing): the fallback for every
// agency that hasn't connected its own login (spec §6.5). One row per service.
// Secrets are encrypted like AgencyConnection's and never leave this module
// except to the token helpers in ./google.ts.
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import { lockMailboxes, mailboxOfOtherAgency } from "@/lib/agencies/mailbox";

/** GOOGLE: the grey account's OAuth grant. GOOGLE_ADS: the grey Ads manager account
 * (secrets `{ managerCustomerId }`); its calls use the GOOGLE grant (scope `adwords`).
 * GOOGLE_GBP: the platform GBP account, a `business.manage` grant on the GBP OAuth
 * client (PLATFORM_GBP_CLIENT_*); the grey GBP step prefers it (./gbp-account.ts). */
export type PlatformService = "GOOGLE" | "GOOGLE_ADS" | "GOOGLE_GBP";

/**
 * The grey account is missing, broken or not set up. Callers stop here: the
 * next step down would be Magnet's own login, which agency work never uses.
 */
export class PlatformConnectionError extends Error {
  constructor(
    public service: PlatformService,
    public reason = "not connected",
  ) {
    super(`The platform ${service} account is ${reason}`);
    this.name = "PlatformConnectionError";
  }
}

/** The grey account's address is already an agency's Gmail mailbox (E2 review): not saved. */
export class PlatformMailboxTakenError extends Error {
  constructor() {
    super("This address is already an agency's Gmail: connect the platform account with its own address");
    this.name = "PlatformMailboxTakenError";
  }
}

/**
 * Saves the grey account. For GOOGLE with an address, the mailbox rule is
 * checked here, at the write (E2 review): under the shared mailbox lock, in one
 * transaction, an address that is any agency's GOOGLE_GMAIL (case-insensitive)
 * is refused with PlatformMailboxTakenError, so a racing agency connect can't
 * slip in between the check and the save.
 */
export async function savePlatformConnection(
  service: PlatformService,
  secrets: { refreshToken: string } | { managerCustomerId: string },
  accountEmail: string | null,
): Promise<void> {
  const secretsEnc = encryptKey(JSON.stringify(secrets));
  await prisma.$transaction(async (tx) => {
    if (service === "GOOGLE" && accountEmail) {
      await lockMailboxes(tx);
      if (await mailboxOfOtherAgency(accountEmail, null, tx)) throw new PlatformMailboxTakenError();
    }
    await tx.platformConnection.upsert({
      where: { service },
      create: { service, secretsEnc, accountEmail },
      update: { secretsEnc, accountEmail, status: "CONNECTED", lastError: null },
    });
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

/**
 * The row's id and status, plus its secrets when CONNECTED (for the login
 * resolver in ./client-login.ts, which tells a missing row from a BROKEN one).
 */
export async function platformConnectionState(service: PlatformService): Promise<{
  id: string;
  status: string;
  accountEmail: string | null;
  secrets: Record<string, string>;
} | null> {
  const row = await prisma.platformConnection.findUnique({
    where: { service },
    select: { id: true, status: true, secretsEnc: true, accountEmail: true },
  });
  if (!row) return null;
  const secrets = row.status === "CONNECTED" ? (JSON.parse(decryptKey(row.secretsEnc)) as Record<string, string>) : {};
  return { id: row.id, status: row.status, accountEmail: row.accountEmail, secrets };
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
