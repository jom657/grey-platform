// Which Gmail account an email goes out from (spec §6.5; CLAUDE.md grey-label rule 2):
//   house    → Magnet's env Gmail (GMAIL_*), only for mail to Magnet's own (HOUSE) clients.
//   platform → the grey account (info@team.marketing) for everything else: team
//              mail, agency users, portal mail. Not connected → nothing is sent.
// Never the env Gmail for agency mail.
import { google } from "googleapis";
import prisma from "@/lib/prisma";
import { getPlatformBrand, houseBrandName } from "./brand";
import { getPlatformConnection } from "./connections";
import { getPlatformGoogleAuth, type OAuth2Client } from "./google";

export type GmailSender = { auth: OAuth2Client; fromEmail: string; fromName: string };
export type SenderKind = "house" | "platform";

/** Magnet's own sender (env GMAIL_*), named HOUSE_SENDER_NAME. Null when not set up. */
export function houseSender(): GmailSender | null {
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_USER_EMAIL } = process.env;
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN || !GMAIL_USER_EMAIL) return null;
  const auth = new google.auth.OAuth2(GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET);
  auth.setCredentials({ refresh_token: GMAIL_REFRESH_TOKEN });
  return { auth, fromEmail: GMAIL_USER_EMAIL, fromName: houseBrandName() };
}

/** The grey account, named after the platform. Null when it isn't connected. */
export async function platformSender(): Promise<GmailSender | null> {
  const auth = await getPlatformGoogleAuth();
  if (!auth) return null;
  const conn = await getPlatformConnection("GOOGLE");
  if (!conn?.accountEmail) return null;
  return { auth, fromEmail: conn.accountEmail, fromName: getPlatformBrand().name };
}

/**
 * A Magnet (HOUSE) project: its client account is on the HOUSE agency, or it has
 * no client account at all (getAgencyForProject treats those as HOUSE).
 */
const HOUSE_PROJECT = {
  OR: [{ clientAccount: { agency: { kind: "HOUSE" as const } } }, { clientAccountId: null }],
};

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
    where: { clientAccountId: null, clientEmail: { not: null } },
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
