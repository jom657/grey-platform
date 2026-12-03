import prisma from "@/lib/prisma";

/**
 * Which of these addresses must not get this email (Task E2). Since E2 every
 * agency's clients get email in their agency's name, so the old white-label
 * drop is gone; what is left keeps one agency's client away from another's
 * mail and from team mail:
 *
 * - Client email (`sendingAgencyId` = the agency it goes out as): an address
 *   that belongs to a client of some agency, but of none of this agency's
 *   clients, is dropped, so agency B's client never gets mail in agency A's
 *   name (whatever the caller passed as recipients).
 * - Team email (`sendingAgencyId` null, the platform's name): every client
 *   address is dropped; clients only ever hear from their own agency.
 *
 * Active team users (ADMIN / MANAGER / MEMBER) are never dropped, even if they
 * sit on a client record. Compared lowercase, because stored addresses aren't
 * normalized everywhere. Only the addresses asked about are looked up.
 */
export async function findBlockedRecipients(emails: string[], sendingAgencyId: string | null): Promise<Set<string>> {
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const hits = new Set<string>();
  if (wanted.length === 0) return hits;

  // Every agency each address is a client of.
  const agenciesOf = new Map<string, Set<string>>();
  const note = (email: string | null | undefined, agencyId: string | null | undefined) => {
    if (!email || !agencyId) return;
    const e = email.trim().toLowerCase();
    if (!wanted.includes(e)) return;
    const set = agenciesOf.get(e) ?? new Set<string>();
    set.add(agencyId);
    agenciesOf.set(e, set);
  };
  const ci = (field: string) => wanted.map((email) => ({ [field]: { equals: email, mode: "insensitive" as const } }));
  // Arrays can't be matched case-insensitively: the lowercase form plus the forms given.
  const arrayForms = [...new Set([...wanted, ...emails.map((e) => e.trim())])];

  const accounts = await prisma.clientAccount.findMany({
    where: { OR: [...ci("contactEmail"), { ccEmails: { hasSome: arrayForms } }] },
    select: { agencyId: true, contactEmail: true, ccEmails: true },
  });
  for (const a of accounts) {
    note(a.contactEmail, a.agencyId);
    a.ccEmails.forEach((e) => note(e, a.agencyId));
  }

  // A project carries its own agency (a copy or an unlinked project included).
  const projects = await prisma.project.findMany({
    where: {
      OR: [
        ...ci("clientEmail"),
        { clientUsers: { some: { OR: ci("email") } } },
      ],
    },
    select: { agencyId: true, clientEmail: true, clientUsers: { select: { email: true } } },
  });
  for (const p of projects) {
    note(p.clientEmail, p.agencyId);
    p.clientUsers.forEach((u) => note(u.email, p.agencyId));
  }

  // The AI Agents client is a separate record with its own addresses, and is
  // what Send Client Update and task emails send to.
  const agentClients = await prisma.client.findMany({
    where: { OR: [...ci("contactEmail"), { ccEmails: { hasSome: arrayForms } }] },
    select: {
      contactEmail: true,
      ccEmails: true,
      clientAccount: { select: { agencyId: true } },
      projectLink: { select: { project: { select: { agencyId: true } } } },
    },
  });
  for (const c of agentClients) {
    const agencyIds = [c.clientAccount?.agencyId, c.projectLink?.project?.agencyId];
    for (const agencyId of agencyIds) {
      note(c.contactEmail, agencyId);
      c.ccEmails.forEach((e) => note(e, agencyId));
    }
  }

  for (const [email, agencies] of agenciesOf) {
    if (sendingAgencyId === null || !agencies.has(sendingAgencyId)) hits.add(email);
  }
  if (hits.size === 0) return hits;

  // Our own team can end up on a client record by mistake, and must keep getting their email.
  const team = await prisma.user.findMany({
    where: {
      // Team only: agency staff (AGENCY) are not exempt.
      role: { in: ["ADMIN", "MANAGER", "MEMBER"] },
      isActive: true,
      OR: [...hits].map((email) => ({ email: { equals: email, mode: "insensitive" as const } })),
    },
    select: { email: true },
  });
  for (const u of team) hits.delete(u.email.trim().toLowerCase());
  return hits;
}
