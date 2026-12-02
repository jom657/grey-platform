// Which Gmail account an email goes out from (parity design §6.7; CLAUDE.md
// grey-label rule 2). There is no server-setting Gmail (Task B0).
//   pickSender(ctx) → client email, in the agency's name (Task E1). The agency
//              comes from the context (client account → project → agency id),
//              never from the recipient address. Its own Gmail (AgencyConnection
//              GOOGLE_GMAIL) → AGENCY_GMAIL; else the grey account with the
//              agency's brand and Reply-To = Agency.replyToEmail → GREY_AS_AGENCY;
//              else NONE. Magnet goes the same way as every agency.
//   platformSender() → team email and agency staff (notifications, digests,
//              sign-in codes): the grey account in the platform's name only.
import { google } from "googleapis";
import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { getPlatformBrand } from "./brand";
import { PlatformConnectionError, getPlatformConnection } from "./connections";
import { getPlatformGoogleAuth, type OAuth2Client } from "./google";

export type GmailSender = { auth: OAuth2Client; fromEmail: string; fromName: string };

/**
 * Which kind of client email this is (E2 follow-up), checked in one place,
 * `clientEmailGate`:
 * - "automatic" (default): sent by the app on its own (task emails, updates,
 *   replies, notifications, digests). Held until the agency's 7-day notice ends.
 * - "requested": the recipient asked for it (sign-in code, password reset) or a
 *   team member clicked "invite" (portal welcome). Not held by the notice, but
 *   still needs a sender (NONE → not sent) and still obeys OUTBOUND_MODE.
 */
export type ClientEmailKind = "automatic" | "requested";

/** What a client-facing email is about: the sender's agency is resolved from it. */
export type SenderContext = { clientAccountId?: string; projectId?: string; agencyId?: string; kind?: ClientEmailKind };

export type PickedSender =
  | { kind: "AGENCY_GMAIL" | "GREY_AS_AGENCY"; agencyId: string; sender: GmailSender; fromName: string; replyTo?: string }
  | { kind: "NONE"; reason: string };

/** The grey account, named after the platform. Null when it isn't connected. */
export async function platformSender(): Promise<GmailSender | null> {
  const auth = await getPlatformGoogleAuth();
  if (!auth) return null;
  const conn = await getPlatformConnection("GOOGLE");
  if (!conn?.accountEmail) return null;
  return { auth, fromEmail: conn.accountEmail, fromName: getPlatformBrand().name };
}

/** True when the context names something to resolve an agency from. */
export function hasSenderContext(ctx: SenderContext | null | undefined): ctx is SenderContext {
  return !!ctx && !!(ctx.clientAccountId || ctx.projectId || ctx.agencyId);
}

/**
 * The agency a client email is sent for. The most specific id wins, and a
 * client or project that can't be found is null: it never falls through to a
 * less specific id, so a stale id can't borrow another agency's sender.
 */
export async function agencyIdForContext(ctx: SenderContext): Promise<string | null> {
  if (!hasSenderContext(ctx)) return null;
  if (ctx.clientAccountId) {
    const c = await prisma.clientAccount.findUnique({ where: { id: ctx.clientAccountId }, select: { agencyId: true } });
    return c?.agencyId ?? null;
  }
  if (ctx.projectId) {
    const p = await prisma.project.findUnique({ where: { id: ctx.projectId }, select: { agencyId: true } });
    return p?.agencyId ?? null;
  }
  return ctx.agencyId ?? null;
}

/**
 * Client email in the agency's name. A BROKEN own Gmail is NONE: it never drops
 * to the grey account (the resolver rule). Safe mode is checked at the send.
 */
export async function pickSender(ctx: SenderContext): Promise<PickedSender> {
  if (!hasSenderContext(ctx)) return { kind: "NONE", reason: "No client, project or agency given" };
  const agencyId = await agencyIdForContext(ctx);
  if (!agencyId) return { kind: "NONE", reason: "Client or project not found" };
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { name: true, brandName: true, replyToEmail: true },
  });
  if (!agency) return { kind: "NONE", reason: "Agency not found" };
  const fromName = agency.brandName?.trim() || agency.name;
  const replyTo = agency.replyToEmail?.trim() || undefined;

  let login;
  try {
    login = await resolveAgencyGoogle(agencyId, "GOOGLE_GMAIL");
  } catch (err) {
    if (err instanceof AgencyConnectionError) return { kind: "NONE", reason: "Agency Gmail is broken: reconnect it" };
    if (err instanceof PlatformConnectionError) return { kind: "NONE", reason: "Agency sender not connected" };
    throw err;
  }

  if (login.kind === "GREY") {
    if (!replyTo) return { kind: "NONE", reason: "Agency has no reply-to address for client email" };
    const grey = await platformSender();
    if (!grey) return { kind: "NONE", reason: "Agency sender not connected" };
    return { kind: "GREY_AS_AGENCY", agencyId, sender: { ...grey, fromName }, fromName, replyTo };
  }

  const client = googleClientFor("GOOGLE_GMAIL");
  if (!client || !login.accountEmail) return { kind: "NONE", reason: "Agency sender not connected" };
  const auth = new google.auth.OAuth2(client.id, client.secret);
  auth.setCredentials({ access_token: login.accessToken });
  return { kind: "AGENCY_GMAIL", agencyId, sender: { auth, fromEmail: login.accountEmail, fromName }, fromName, replyTo };
}
