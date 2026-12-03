// Gmail for email-task replies: read the client's thread and send a plain-text
// reply inside it. A thread lives in the mailbox of the task's project's agency
// (Task E2: every agency, Magnet included; the inbox routine files Magnet's
// mail), so this uses that agency's own Gmail connection (AgencyConnection
// GOOGLE_GMAIL). The grey account can't see an agency's mailbox, so it is never
// used here; no own login → not configured. Never another agency's mailbox.
// There is no server-setting Gmail (Task B0). Pure builders are exported for tests.
//
// Reading needs a Gmail read scope, which new sign-ins no longer ask for (no
// `gmail.readonly`, so Google's verification needs no CASA assessment; Jom
// 2026-12-03). readThread checks the grant's scopes first and answers
// { ok: false, reason: "no_scope", error: READ_NOT_ENABLED } without calling
// Gmail; drafts then use the task's excerpt and replies thread by threadId only.
// Older grants that still carry gmail.readonly keep reading. Sending is unaffected.
import { google, type gmail_v1 } from "googleapis";
import { encodeAddress, encodeHeaderValue } from "@/lib/gmail";
import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { googleClientFor } from "@/lib/agencies/google-oauth";

// Every connected agency mailbox address seen, remembered whenever one is
// resolved so the pure helpers below (ownAddresses / isOwnAddress) count it as
// us. On globalThis, like the token caches: server actions and workers can load
// separate copies.
const mem = globalThis as unknown as { inboxEmails?: Set<string> };
function remember(email: string) {
  (mem.inboxEmails ??= new Set()).add(email.toLowerCase());
}

/** An agency mailbox's address (its connection label, set to the signed-in address), or null. No token fetch. */
export async function inboxAddress(agencyId: string): Promise<string | null> {
  const own = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service: "GOOGLE_GMAIL" } },
    select: { status: true, label: true },
  });
  const email = own?.status === "CONNECTED" ? own.label?.trim().toLowerCase() || null : null;
  if (email) remember(email);
  return email;
}

/**
 * An agency's mailbox: its own CONNECTED Gmail login, or null. Own row only
 * (checked first), so a missing login never resolves to the grey account.
 */
export async function getInboxGmail(
  agencyId: string,
): Promise<{ gmail: gmail_v1.Gmail; email: string; accessToken: string } | null> {
  const own = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service: "GOOGLE_GMAIL" } },
    select: { status: true },
  });
  if (own?.status !== "CONNECTED") return null;
  const client = googleClientFor("GOOGLE_GMAIL");
  if (!client) return null;
  try {
    const login = await resolveAgencyGoogle(agencyId, "GOOGLE_GMAIL");
    if (login.kind !== "AGENCY" || !login.accountEmail) return null;
    remember(login.accountEmail);
    const auth = new google.auth.OAuth2(client.id, client.secret);
    auth.setCredentials({ access_token: login.accessToken });
    return { gmail: google.gmail({ version: "v1", auth }), email: login.accountEmail, accessToken: login.accessToken };
  } catch (err) {
    if (err instanceof AgencyConnectionError) return null;
    throw err;
  }
}

/** Whether replies can be read and sent (this agency's own Gmail is connected). */
export async function isInboxConfigured(agencyId: string): Promise<boolean> {
  const own = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service: "GOOGLE_GMAIL" } },
    select: { status: true },
  });
  return own?.status === "CONNECTED" && !!googleClientFor("GOOGLE_GMAIL");
}

export type ThreadMessage = {
  id: string;
  rfcMessageId: string | null;
  from: string;
  fromEmail: string;
  to: string[];
  cc: string[];
  subject: string;
  date: Date;
  text: string;
};

export type ReadThreadResult =
  | { ok: true; messages: ThreadMessage[] }
  | { ok: false; reason: "not_configured" | "no_scope" | "error"; error?: string };

/**
 * Addresses that are us: never a reply's recipient, never "the client's latest
 * message". Every connected agency mailbox (known once it has been resolved,
 * which every reply flow does by reading the thread first), plus
 * AGENCY_EMAIL_DOMAINS below. No built-in address (E2 review: no Magnet fallback).
 */
export function ownAddresses(): string[] {
  return [...new Set([...(mem.inboxEmails ?? [])].map((a) => a.toLowerCase()))];
}

// A mailbox on a public provider doesn't make everyone on that provider "us".
const PUBLIC_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "aol.com"]);

/** Our domains: the known mailboxes' (public providers excluded) plus AGENCY_EMAIL_DOMAINS (comma separated). */
function ownDomains(): string[] {
  const extra = (process.env.AGENCY_EMAIL_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase());
  const mailboxDomains = ownAddresses()
    .map((a) => a.split("@")[1])
    .filter((d) => d && !PUBLIC_DOMAINS.has(d));
  return [...new Set([...mailboxDomains, ...extra].filter(Boolean))];
}

/** Anyone at the agency (a teammate answering from their own mailbox counts as us). */
export function isOwnAddress(address: string): boolean {
  const a = address.toLowerCase();
  return ownAddresses().includes(a) || ownDomains().some((d) => a.endsWith(`@${d}`));
}

const emailsIn = (header: string | null | undefined): string[] =>
  (header ?? "")
    .split(",")
    .map((part) => (part.match(/<([^>]+)>/)?.[1] ?? part).trim().toLowerCase())
    .filter((a) => /^[^\s@]+@[^\s@]+$/.test(a));

const decode = (data: string | null | undefined) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");

function findPart(part: gmail_v1.Schema$MessagePart | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return decode(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found !== null) return found;
  }
  return null;
}

function htmlToText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
}

/** Drop the quoted history a mail client appends below a reply. */
function trimQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cut = lines.findIndex(
    (l) => /^On .+wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message\s*-{2,}/i.test(l.trim()) || /^>/.test(l)
  );
  return (cut >= 0 ? lines.slice(0, cut) : lines)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseThread(thread: gmail_v1.Schema$Thread): ThreadMessage[] {
  return (thread.messages ?? [])
    .map((m) => {
      const h = (name: string) =>
        m.payload?.headers?.find((x) => x.name?.toLowerCase() === name.toLowerCase())?.value ?? null;
      const from = h("From") ?? "";
      const plain = findPart(m.payload, "text/plain");
      const html = plain === null ? findPart(m.payload, "text/html") : null;
      return {
        id: m.id ?? "",
        rfcMessageId: h("Message-ID") ?? h("Message-Id"),
        from,
        fromEmail: emailsIn(from)[0] ?? "",
        to: emailsIn(h("To")),
        cc: emailsIn(h("Cc")),
        subject: h("Subject") ?? "",
        date: new Date(Number(m.internalDate ?? 0)),
        text: trimQuoted(plain ?? htmlToText(html ?? "")),
      };
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** What reply features say when the mailbox's grant can't read mail. */
export const READ_NOT_ENABLED = "Reading email isn't enabled";

/** Any of these lets the platform read a thread; new sign-ins ask for none of them. */
const GMAIL_READ_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://mail.google.com/",
];

/** Pure: whether a space-separated scope list includes a Gmail read scope. */
export function scopesAllowGmailRead(scope: string | null | undefined): boolean {
  const granted = (scope ?? "").split(/\s+/);
  return GMAIL_READ_SCOPES.some((s) => granted.includes(s));
}

// Access token → can it read mail. Tokens live about an hour; on globalThis like
// the other token caches (server actions and workers can load separate copies).
const scopeMem = globalThis as unknown as { gmailReadScope?: Map<string, { canRead: boolean; at: number }> };
const SCOPE_TTL_MS = 50 * 60 * 1000;

/**
 * Whether this access token's grant can read Gmail, from Google's tokeninfo
 * endpoint (token in the POST body, never a URL). Null when it can't be told
 * (network or Google error): the caller then tries the read and maps a 403.
 */
export async function grantCanReadGmail(accessToken: string): Promise<boolean | null> {
  const cache = (scopeMem.gmailReadScope ??= new Map());
  const hit = cache.get(accessToken);
  if (hit && Date.now() - hit.at < SCOPE_TTL_MS) return hit.canRead;
  try {
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: accessToken }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { scope?: string };
    if (typeof json.scope !== "string") return null;
    const canRead = scopesAllowGmailRead(json.scope);
    if (cache.size > 500) cache.clear();
    cache.set(accessToken, { canRead, at: Date.now() });
    return canRead;
  } catch {
    return null;
  }
}

/** Read a thread from the mailbox of `agencyId` (the task's project's agency). */
export async function readThread(threadId: string, agencyId: string): Promise<ReadThreadResult> {
  const inbox = await getInboxGmail(agencyId);
  if (!inbox) return { ok: false, reason: "not_configured" };
  // No read scope on the grant (new sign-ins): refuse without calling Gmail.
  if ((await grantCanReadGmail(inbox.accessToken)) === false) {
    return { ok: false, reason: "no_scope", error: READ_NOT_ENABLED };
  }
  const { gmail } = inbox;
  try {
    const res = await gmail.users.threads.get({ userId: "me", id: threadId, format: "full" });
    return { ok: true, messages: parseThread(res.data) };
  } catch (e) {
    const err = e as { code?: number; message?: string };
    const msg = err.message ?? String(e);
    if (err.code === 403 && /insufficient|scope|permission/i.test(msg)) return { ok: false, reason: "no_scope", error: READ_NOT_ENABLED };
    return { ok: false, reason: "error", error: msg };
  }
}

/** Reply-all on the client's latest message (ours skipped); no client message → the task sender. */
export function replyAllRecipients(
  messages: ThreadMessage[],
  fallbackTo: string
): { to: string[]; cc: string[]; answers: ThreadMessage | null } {
  const answers = [...messages].reverse().find((m) => m.fromEmail && !isOwnAddress(m.fromEmail)) ?? null;
  if (!answers) return { to: [fallbackTo.toLowerCase()], cc: [], answers: null };
  const to = [answers.fromEmail];
  const cc = [...new Set([...answers.to, ...answers.cc])].filter((a) => !isOwnAddress(a) && !to.includes(a));
  return { to, cc, answers };
}

export function replySubject(subject: string): string {
  const s = subject.replace(/[\r\n]+/g, " ").trim();
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/** Plain-text RFC 2822 reply, base64 body (UTF-8 safe), threaded when we know the parent. */
export function buildReplyRaw(a: {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  inReplyTo: string | null;
  references: string[];
  /** Our own Message-ID, so a send can be found in the thread if its outcome is unknown. */
  messageId?: string;
  /** The mailbox it goes out from (the agency's Gmail login's address). Required: there is no default sender. */
  fromEmail: string;
  /** The display name: the project's agency's brand (E2). */
  fromName: string;
}): string {
  const fromEmail = a.fromEmail.trim();
  if (!fromEmail || /[\r\n]/.test(fromEmail)) throw new Error("A reply needs the sending mailbox's address");
  const headers = [`From: ${encodeAddress(a.fromName, fromEmail)}`, `To: ${a.to.join(", ")}`];
  if (a.cc.length) headers.push(`Cc: ${a.cc.join(", ")}`);
  headers.push(`Subject: ${encodeHeaderValue(a.subject.replace(/[\r\n]+/g, " "))}`);
  if (a.messageId) headers.push(`Message-ID: ${a.messageId}`);
  if (a.inReplyTo) headers.push(`In-Reply-To: ${a.inReplyTo}`);
  if (a.references.length) headers.push(`References: ${a.references.join(" ")}`);
  headers.push("MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64");
  const body = Buffer.from(a.body.replace(/\r?\n/g, "\r\n"), "utf8")
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");
  return [...headers, "", body].join("\r\n");
}

/** Send into a thread from the mailbox of `agencyId` (the task's project's agency). */
export async function sendGmailReply(a: { threadId: string; raw: string; agencyId: string }): Promise<{ id: string }> {
  const inbox = await getInboxGmail(a.agencyId);
  if (!inbox) throw new Error("Sending email isn't set up (connect the agency's Gmail under Settings → Agencies)");
  const res = await inbox.gmail.users.messages.send({
    userId: "me",
    requestBody: { raw: Buffer.from(a.raw).toString("base64url"), threadId: a.threadId },
  });
  if (!res.data.id) throw new Error("Gmail returned no message id");
  return { id: res.data.id };
}
