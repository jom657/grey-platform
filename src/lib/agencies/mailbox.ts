// One mailbox, one sender (E2 review). An agency's Gmail connection is the
// address its clients' mail comes from and the mailbox its reply threads live
// in, so the same address can't be two agencies' mailbox, or an agency's and
// the grey account's: the mail and threads of one would show under the other.
import prisma from "@/lib/prisma";

/**
 * Whether `email` may be saved as `agencyId`'s GOOGLE_GMAIL login. Refused when
 * another agency already has it as its GOOGLE_GMAIL, or it is the grey
 * PlatformConnection's address (any status). Compared case-insensitively.
 */
export async function agencyMailboxAllowed(agencyId: string, email: string): Promise<boolean> {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  const others = await prisma.agencyConnection.findMany({
    where: { service: "GOOGLE_GMAIL", agencyId: { not: agencyId }, label: { equals: e, mode: "insensitive" } },
    select: { id: true },
  });
  if (others.length > 0) return false;
  const grey = await prisma.platformConnection.findMany({
    where: { accountEmail: { equals: e, mode: "insensitive" } },
    select: { id: true },
  });
  return grey.length === 0;
}
