// Which Gmail account an email goes out from (parity design §6.7; CLAUDE.md
// grey-label rule 2). There is no server-setting Gmail (Task B0).
//   house    → mail to Magnet's own (HOUSE-agency) clients: Magnet's own Gmail
//              (AgencyConnection GOOGLE_GMAIL), else the grey account in Magnet's
//              name, else nothing (agencySender).
//   platform → the grey account (info@team.marketing) for everything else: team
//              mail (notifications, digests, sign-in codes), agency users, portal
//              mail. Not connected → nothing is sent.
import { google } from "googleapis";
import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { getPlatformBrand } from "./brand";
import { PlatformConnectionError, getPlatformConnection } from "./connections";
import { getPlatformGoogleAuth, type OAuth2Client } from "./google";

export type GmailSender = { auth: OAuth2Client; fromEmail: string; fromName: string };
export type SenderKind = "house" | "platform";

/** The grey account, named after the platform. Null when it isn't connected. */
export async function platformSender(): Promise<GmailSender | null> {
  const auth = await getPlatformGoogleAuth();
  if (!auth) return null;
  const conn = await getPlatformConnection("GOOGLE");
  if (!conn?.accountEmail) return null;
  return { auth, fromEmail: conn.accountEmail, fromName: getPlatformBrand().name };
}

/**
 * Mail in an agency's name: its own Gmail connection, else the grey account with
 * the agency's brand as the display name, else null (not sent). A BROKEN own
 * Gmail stops here: it never drops to the grey account.
 */
export async function agencySender(agencyId: string): Promise<GmailSender | null> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { brandName: true } });
  if (!agency) return null;
  let login;
  try {
    login = await resolveAgencyGoogle(agencyId, "GOOGLE_GMAIL");
  } catch (err) {
    if (err instanceof AgencyConnectionError || err instanceof PlatformConnectionError) return null;
    throw err;
  }
  if (login.kind === "GREY") {
    const grey = await platformSender();
    return grey && { ...grey, fromName: agency.brandName };
  }
  const client = googleClientFor("GOOGLE_GMAIL");
  if (!client || !login.accountEmail) return null;
  const auth = new google.auth.OAuth2(client.id, client.secret);
  auth.setCredentials({ access_token: login.accessToken });
  return { auth, fromEmail: login.accountEmail, fromName: agency.brandName };
}

/** The HOUSE agency's sender (mail to Magnet's own clients). */
export async function houseAgencySender(): Promise<GmailSender | null> {
  const house = await prisma.agency.findFirst({ where: { kind: "HOUSE" }, select: { id: true } });
  return house ? agencySender(house.id) : null;
}

/**
 * A Magnet (HOUSE) project: its own agency (Project.agencyId, equal to its
 * client's) is the HOUSE agency. A client-less project keeps its agency.
 */
const HOUSE_PROJECT = { agency: { kind: "HOUSE" as const } };

const norm = (e: string | null | undefined) => (e ?? "").trim().toLowerCase();
const anyEmail = (emails: string[]) => emails.map((email) => ({ email: { equals: email, mode: "insensitive" as const } }));

/**
 * "house" iff a recipient is one of Magnet's own clients (a HOUSE-agency client
 * account's contact/cc/project address, an AI Agents client on a HOUSE client,
 * or a CLIENT user on a HOUSE-agency project) and no recipient is agency staff.
 * Everything else is "platform". Agency staff win the tie: agency-facing mail
 * never carries Magnet's sender.
 */
export async function pickSenderKind(recipients: string[]): Promise<SenderKind> {
  const emails = [...new Set(recipients.map(norm).filter(Boolean))];
  if (emails.length === 0) return "platform";

  const agencyStaff = await prisma.user.findMany({
    where: { role: "AGENCY", OR: anyEmail(emails) },
    select: { email: true },
  });
  if (agencyStaff.length > 0) return "platform";

  const portalUsers = await prisma.user.findMany({
    where: {
      role: "CLIENT",
      OR: anyEmail(emails),
      clientOf: { some: HOUSE_PROJECT },
    },
    select: { email: true },
  });
  if (portalUsers.length > 0) return "house";

  const house = new Set<string>();
  const add = (e: string | null | undefined) => {
    if (e) house.add(norm(e));
  };
  const accounts = await prisma.clientAccount.findMany({
    where: { agency: { kind: "HOUSE" } },
    select: { contactEmail: true, ccEmails: true, project: { select: { clientEmail: true } } },
  });
  for (const a of accounts) {
    add(a.contactEmail);
    a.ccEmails.forEach(add);
    add(a.project?.clientEmail);
  }
  const unlinked = await prisma.project.findMany({
    where: { clientAccountId: null, agency: { kind: "HOUSE" }, clientEmail: { not: null } },
    select: { clientEmail: true },
  });
  for (const p of unlinked) add(p.clientEmail);
  // Send Client Update and task emails address the AI Agents client record.
  const agentClients = await prisma.client.findMany({
    where: {
      OR: [
        { clientAccount: { agency: { kind: "HOUSE" } } },
        { projectLink: { project: HOUSE_PROJECT } },
      ],
    },
    select: { contactEmail: true, ccEmails: true },
  });
  for (const c of agentClients) {
    add(c.contactEmail);
    c.ccEmails.forEach(add);
  }
  return emails.some((e) => house.has(e)) ? "house" : "platform";
}
