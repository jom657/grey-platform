// One mailbox, one sender (E2 review). An agency's Gmail connection is the
// address its clients' mail comes from and the mailbox its reply threads live
// in, so the same address can't be two agencies' mailbox, or an agency's and
// the grey account's: the mail and threads of one would show under the other.
//
// The rule spans two tables (AgencyConnection GOOGLE_GMAIL labels and the grey
// PlatformConnection's accountEmail), so no single unique index can hold it.
// Every write of either goes through a transaction that first takes one
// Postgres advisory lock (`lockMailboxes`), then checks, then saves: two
// connects racing on the same address are serialised, and the second one sees
// the first and is refused.
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";

type Db = Prisma.TransactionClient | typeof prisma;

/** Serialises every mailbox write until the end of the transaction `tx`. */
export async function lockMailboxes(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('platform:gmail-mailbox'))::text`;
}

/** Another agency already has `email` as its GOOGLE_GMAIL (case-insensitive). */
export async function mailboxOfOtherAgency(email: string, agencyId: string | null, db: Db = prisma): Promise<boolean> {
  const e = email.trim().toLowerCase();
  const rows = await db.agencyConnection.findMany({
    where: {
      service: "GOOGLE_GMAIL",
      ...(agencyId ? { agencyId: { not: agencyId } } : {}),
      label: { equals: e, mode: "insensitive" },
    },
    select: { id: true },
  });
  return rows.length > 0;
}

/**
 * Whether `email` may be saved as `agencyId`'s GOOGLE_GMAIL login. Refused when
 * another agency already has it as its GOOGLE_GMAIL, or it is the grey
 * PlatformConnection's address (any status). Compared case-insensitively.
 */
export async function agencyMailboxAllowed(agencyId: string, email: string, db: Db = prisma): Promise<boolean> {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  if (await mailboxOfOtherAgency(e, agencyId, db)) return false;
  const grey = await db.platformConnection.findMany({
    where: { accountEmail: { equals: e, mode: "insensitive" } },
    select: { id: true },
  });
  return grey.length === 0;
}

/**
 * Saves an agency's Gmail login only if its address is free: lock, check and
 * save in one transaction. Returns false (nothing saved) when it is taken.
 */
export async function saveAgencyMailbox(
  agencyId: string,
  secrets: { refreshToken: string; accountEmail: string },
  oauthClientId: string,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockMailboxes(tx);
    if (!(await agencyMailboxAllowed(agencyId, secrets.accountEmail, tx))) return false;
    await saveConnection(agencyId, "GOOGLE_GMAIL", secrets, secrets.accountEmail, oauthClientId, tx);
    return true;
  });
}
