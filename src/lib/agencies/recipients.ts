import prisma from "@/lib/prisma";

/**
 * Which of these addresses belong to a white-label client. Those people must
 * never hear from us, so sendEmail drops them. Compared lowercase, because
 * stored addresses aren't normalized everywhere.
 */
export async function findWhiteLabelRecipients(emails: string[]): Promise<Set<string>> {
  const hits = new Set<string>();
  if (emails.length === 0) return hits;

  const clients = await prisma.clientAccount.findMany({
    where: { agency: { kind: "WHITE_LABEL" } },
    select: {
      contactEmail: true,
      ccEmails: true,
      project: {
        select: {
          clientEmail: true,
          clientUsers: { select: { email: true } },
        },
      },
    },
  });

  // The AI Agents client is a separate record with its own addresses, and is what
  // Send Client Update and task emails send to.
  const agentClients = await prisma.client.findMany({
    where: {
      OR: [
        { clientAccount: { agency: { kind: "WHITE_LABEL" } } },
        { projectLink: { project: { agency: { kind: "WHITE_LABEL" } } } },
      ],
    },
    select: { contactEmail: true, ccEmails: true },
  });

  const blocked = new Set<string>();
  const add = (e: string | null | undefined) => {
    if (e) blocked.add(e.trim().toLowerCase());
  };
  for (const c of agentClients) {
    add(c.contactEmail);
    c.ccEmails.forEach(add);
  }
  for (const c of clients) {
    add(c.contactEmail);
    c.ccEmails.forEach(add);
    add(c.project?.clientEmail);
    c.project?.clientUsers.forEach((u) => add(u.email));
  }

  // A project carries its own agency: a white-label project with no client
  // account (a copy, or unlinked) still belongs to the agency's client.
  const projects = await prisma.project.findMany({
    where: { agency: { kind: "WHITE_LABEL" } },
    select: { clientEmail: true, clientUsers: { select: { email: true } } },
  });
  for (const p of projects) {
    add(p.clientEmail);
    p.clientUsers.forEach((u) => add(u.email));
  }

  for (const email of emails) {
    const normalized = email.trim().toLowerCase();
    if (blocked.has(normalized)) hits.add(normalized);
  }
  if (hits.size === 0) return hits;

  // Our own team can end up on a client record by mistake, and must keep getting
  // their email. An address shared with a house client stays blocked on purpose:
  // missing an email is the smaller harm than exposing us to a white-label client.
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

/** LSA ids of white-label clients, digits only, which must not run on our Google login. */
export async function whiteLabelLsaCustomerIds(): Promise<Set<string>> {
  const clients = await prisma.clientAccount.findMany({
    where: { agency: { kind: "WHITE_LABEL" }, lsaCustomerId: { not: null } },
    select: { lsaCustomerId: true },
  });
  const ids = new Set<string>();
  for (const c of clients) {
    for (const id of (c.lsaCustomerId ?? "").split(",")) {
      if (id.trim()) ids.add(id.replace(/\D/g, ""));
    }
  }
  return ids;
}
