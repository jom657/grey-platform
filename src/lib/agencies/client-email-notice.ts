// When an agency's clients start getting email in its name (parity design §6.7,
// Task E2). The switch is the same for every agency, Magnet included, with no
// per-agency opt-in:
//   a sender (pickSender is not NONE) AND Agency.replyToEmail set AND
//   now >= Agency.clientEmailStartsAt.
// clientEmailStartsAt is set automatically, to now + 7 days, the first time the
// agency is able to send (sender + replyToEmail). Until then, and for those 7
// days, nothing goes to its clients; the agency page and its portal show the
// notice. Nobody gets client email on the day it is set.
import prisma from "@/lib/prisma";
import { pickSender, type ClientEmailKind, type PickedSender } from "@/lib/platform/sender";

export const CLIENT_EMAIL_NOTICE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ClientEmailState =
  /** No sender or no reply-to yet: no date set, nothing goes out. */
  | { state: "NOT_READY"; reason: string }
  /** The 7-day notice is running. */
  | { state: "SCHEDULED"; startsAt: Date }
  /** Client email is on. */
  | { state: "ON"; startsAt: Date };

export type ClientEmailGate = { open: true } | { open: false; reason: string; startsAt?: Date };

/** Where automatic client email stands, from rows already read (no network, no writes). */
export type ClientEmailStatus =
  | { state: "OFF"; reason: string; notStarted?: true }
  | { state: "NOTICE"; startsAt: Date }
  | { state: "ON"; startsAt: Date };

export const NO_REPLY_TO_REASON = "Agency has no reply-to address for client email";
export const NOTICE_NOT_STARTED = "notice not started";

/**
 * The client email rule for automatic mail, pure: a sender (senderReason null;
 * otherwise why there's none) AND a reply-to AND a start date in the past. The
 * gate below applies it on every send (after starting the notice when the date
 * is still empty); the Health page and CLIENT_EMAIL_OFF read it as is.
 */
export function clientEmailStatus(input: {
  senderReason: string | null;
  replyToEmail: string | null;
  startsAt: Date | null;
  now: Date;
}): ClientEmailStatus {
  if (input.senderReason !== null) return { state: "OFF", reason: input.senderReason };
  if (!input.replyToEmail?.trim()) return { state: "OFF", reason: NO_REPLY_TO_REASON };
  if (!input.startsAt) return { state: "OFF", reason: NOTICE_NOT_STARTED, notStarted: true };
  return input.now.getTime() < input.startsAt.getTime() ? { state: "NOTICE", startsAt: input.startsAt } : { state: "ON", startsAt: input.startsAt };
}

/** The date the notice ends, for an agency that becomes able to send at `now`. */
export function noticeEndsAt(now: Date): Date {
  return new Date(now.getTime() + CLIENT_EMAIL_NOTICE_DAYS * DAY_MS);
}

/** "Your clients will start receiving updates in your name on <date>". */
export function clientEmailNoticeText(startsAt: Date): string {
  const date = startsAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return `Your clients will start receiving updates in your name on ${date}`;
}

/**
 * Sets clientEmailStartsAt (now + 7 days) only if it is still empty, so two
 * racing callers can't move the date. Returns the stored date.
 */
async function startNotice(agencyId: string, now: Date): Promise<Date | null> {
  await prisma.agency.updateMany({
    where: { id: agencyId, clientEmailStartsAt: null },
    data: { clientEmailStartsAt: noticeEndsAt(now) },
  });
  const row = await prisma.agency.findUnique({ where: { id: agencyId }, select: { clientEmailStartsAt: true } });
  return row?.clientEmailStartsAt ?? null;
}

/**
 * The gate every client email passes after its sender is picked: the one place
 * the client email rule is checked. A NONE sender always keeps it shut.
 * - "requested" mail (sign-in codes, password resets, a welcome a team member
 *   sent by clicking invite) only needs that sender: the notice doesn't hold it.
 * - "automatic" mail (the default) also needs a reply-to and a date in the past.
 *   The first time an agency could send, this starts its notice (and still
 *   sends nothing).
 * OUTBOUND_MODE is checked before this, for both kinds.
 */
export async function clientEmailGate(
  picked: PickedSender,
  kind: ClientEmailKind = "automatic",
  now: Date = new Date(),
): Promise<ClientEmailGate> {
  if (picked.kind === "NONE") return { open: false, reason: picked.reason };
  if (kind === "requested") return { open: true };
  const agency = await prisma.agency.findUnique({
    where: { id: picked.agencyId },
    select: { replyToEmail: true, clientEmailStartsAt: true },
  });
  if (!agency) return { open: false, reason: "Agency not found" };
  const rule = (startsAt: Date | null) => clientEmailStatus({ senderReason: null, replyToEmail: agency.replyToEmail, startsAt, now });
  let status = rule(agency.clientEmailStartsAt);
  if (status.state === "OFF" && status.notStarted) {
    // The first time this agency could send: start its notice (and still send nothing).
    const startsAt = await startNotice(picked.agencyId, now);
    if (!startsAt) return { open: false, reason: "Agency not found" };
    status = rule(startsAt);
  }
  if (status.state === "OFF") return { open: false, reason: status.reason };
  if (status.state === "NOTICE") {
    return { open: false, reason: `Client email for this agency starts on ${status.startsAt.toISOString()}`, startsAt: status.startsAt };
  }
  return { open: true };
}

/**
 * Where an agency stands, for its agency page and portal. Starts the notice the
 * first time the agency is able to send (this resolves its sender, so it may
 * fetch a Google token, but only while no date is set yet).
 */
export async function refreshClientEmailState(agencyId: string, now: Date = new Date()): Promise<ClientEmailState> {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { replyToEmail: true, clientEmailStartsAt: true },
  });
  if (!agency) return { state: "NOT_READY", reason: "Agency not found" };
  if (!agency.replyToEmail?.trim()) return { state: "NOT_READY", reason: "Set a client reply-to email" };
  let startsAt = agency.clientEmailStartsAt;
  if (!startsAt) {
    let picked: PickedSender;
    try {
      picked = await pickSender({ agencyId });
    } catch {
      return { state: "NOT_READY", reason: "Couldn't check the agency's sender" };
    }
    if (picked.kind === "NONE") return { state: "NOT_READY", reason: picked.reason };
    startsAt = await startNotice(agencyId, now);
    if (!startsAt) return { state: "NOT_READY", reason: "Agency not found" };
  }
  return now.getTime() < startsAt.getTime() ? { state: "SCHEDULED", startsAt } : { state: "ON", startsAt };
}

/** refreshClientEmailState that never throws (page loads and saves must not fail on it). */
export async function safeClientEmailState(agencyId: string): Promise<ClientEmailState> {
  try {
    return await refreshClientEmailState(agencyId);
  } catch (err) {
    console.error("[client-email] state check failed:", err instanceof Error ? err.message : err);
    return { state: "NOT_READY", reason: "Couldn't check client email" };
  }
}

/**
 * Read-only state for the agency portal (E2 review): one read, never a write
 * and never a sender lookup. The date is set by the send path and the team's
 * agency page; until then the portal shows nothing.
 */
export async function readClientEmailState(agencyId: string, now: Date = new Date()): Promise<ClientEmailState> {
  try {
    const agency = await prisma.agency.findUnique({
      where: { id: agencyId },
      select: { replyToEmail: true, clientEmailStartsAt: true },
    });
    if (!agency?.replyToEmail?.trim() || !agency.clientEmailStartsAt) return { state: "NOT_READY", reason: "Not started" };
    const startsAt = agency.clientEmailStartsAt;
    return now.getTime() < startsAt.getTime() ? { state: "SCHEDULED", startsAt } : { state: "ON", startsAt };
  } catch {
    return { state: "NOT_READY", reason: "Couldn't check client email" };
  }
}
