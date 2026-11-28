// Gmail for email-task replies: read the client's thread (needs a Gmail read
// scope on the shared OAuth token) and send a plain-text reply inside that thread
// as GMAIL_USER_EMAIL (info@). Pure builders are exported for tests.
import type { gmail_v1 } from "googleapis";
import { encodeAddress, encodeHeaderValue, getGmailClient } from "@/lib/gmail";
import { houseBrandName } from "@/lib/platform/brand";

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

const AGENCY_INBOX = "info@magnetmarketingseo.com";

/** Addresses that are us: never a reply's recipient, never "the client's latest message". */
export function ownAddresses(): string[] {
  return [...new Set([process.env.GMAIL_USER_EMAIL, AGENCY_INBOX].filter(Boolean).map((a) => a!.toLowerCase()))];
}

/** Our domains: the agency inbox's, GMAIL_USER_EMAIL's, plus AGENCY_EMAIL_DOMAINS (comma separated). */
function ownDomains(): string[] {
  const extra = (process.env.AGENCY_EMAIL_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase());
  return [...new Set([...ownAddresses().map((a) => a.split("@")[1]), ...extra].filter(Boolean))];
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

export async function readThread(threadId: string): Promise<ReadThreadResult> {
  const gmail = getGmailClient();
  if (!gmail) return { ok: false, reason: "not_configured" };
  try {
    const res = await gmail.users.threads.get({ userId: "me", id: threadId, format: "full" });
    return { ok: true, messages: parseThread(res.data) };
  } catch (e) {
    const err = e as { code?: number; message?: string };
    const msg = err.message ?? String(e);
    if (err.code === 403 && /insufficient|scope|permission/i.test(msg)) return { ok: false, reason: "no_scope", error: msg };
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
}): string {
  const fromEmail = process.env.GMAIL_USER_EMAIL || AGENCY_INBOX;
  const fromName = process.env.AGENCY_NAME || houseBrandName();
  const headers = [`From: ${encodeAddress(fromName, fromEmail)}`, `To: ${a.to.join(", ")}`];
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

export async function sendGmailReply(a: { threadId: string; raw: string }): Promise<{ id: string }> {
  const gmail = getGmailClient();
  if (!gmail) throw new Error("Sending email isn't set up (Gmail credentials missing)");
  const res = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw: Buffer.from(a.raw).toString("base64url"), threadId: a.threadId },
  });
  if (!res.data.id) throw new Error("Gmail returned no message id");
  return { id: res.data.id };
}
