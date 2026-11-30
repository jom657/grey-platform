import { google } from "googleapis";
import { render } from "@react-email/components";
import type { ReactElement } from "react";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { houseBrandName } from "@/lib/platform/brand";
import type { GmailSender } from "@/lib/platform/sender";

// Initialize OAuth2 client
export function getGmailClient() {
  if (
    !process.env.GMAIL_CLIENT_ID ||
    !process.env.GMAIL_CLIENT_SECRET ||
    !process.env.GMAIL_REFRESH_TOKEN
  ) {
    return null;
  }

  const oauth2Client = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET
  );

  oauth2Client.setCredentials({
    refresh_token: process.env.GMAIL_REFRESH_TOKEN,
  });

  return google.gmail({ version: "v1", auth: oauth2Client });
}

export interface GmailAttachment {
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

// RFC 2047 encoded-word for non-ASCII header values. Without this, characters
// like em-dashes, smart quotes, and accented letters get sent as raw UTF-8
// bytes which mail clients render as mojibake (Ã¢Â€Â") and which spam
// filters flag.
export function encodeHeaderValue(s: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

// Encode a "Display Name <email>" address. The display name half may contain
// non-ASCII; the email half is always ASCII.
export function encodeAddress(displayName: string, email: string): string {
  return `${encodeHeaderValue(displayName)} <${email}>`;
}

interface BuildArgs {
  to: string[];
  cc?: string[];
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: GmailAttachment[];
}

// Build RFC 2822 formatted email. When attachments are present, wraps the
// alternative (text/plain + text/html) in a multipart/mixed envelope so the
// attachments sit alongside the body.
function buildRawEmail({
  to,
  cc,
  fromName,
  fromEmail,
  replyTo,
  subject,
  html,
  text,
  attachments,
}: BuildArgs): string {
  const altBoundary = `alt_${Date.now()}`;
  const mixedBoundary = `mixed_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const hasAttachments = attachments && attachments.length > 0;

  const headers: string[] = [
    `From: ${encodeAddress(fromName, fromEmail)}`,
    `To: ${to.join(", ")}`,
  ];
  if (cc && cc.length) headers.push(`Cc: ${cc.join(", ")}`);
  if (replyTo) headers.push(`Reply-To: ${replyTo}`);
  headers.push(`Subject: ${encodeHeaderValue(subject)}`);
  headers.push("MIME-Version: 1.0");

  const altPart = [
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    text || "Please view this email in an HTML-capable client.",
    "",
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "",
    html,
    "",
    `--${altBoundary}--`,
  ];

  if (!hasAttachments) {
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      ...altPart,
    ].join("\r\n");
  }

  // multipart/mixed wrapping the multipart/alternative + each attachment
  const parts: string[] = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    "",
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    "",
    ...altPart,
    "",
  ];

  for (const a of attachments!) {
    const b64 = a.bytes.toString("base64");
    // Wrap base64 at 76 chars per RFC 2045
    const wrapped = b64.replace(/(.{76})/g, "$1\r\n");
    parts.push(
      `--${mixedBoundary}`,
      `Content-Type: ${a.mimeType}; name="${a.filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${a.filename}"`,
      "",
      wrapped,
      ""
    );
  }
  parts.push(`--${mixedBoundary}--`);

  return parts.join("\r\n");
}

export interface GmailSendOptions {
  to: string | string[];
  cc?: string[];
  subject: string;
  react: ReactElement;
  text?: string;
  attachments?: GmailAttachment[];
  replyTo?: string;
  fromName?: string;
  /**
   * The account to send as (src/lib/platform/sender.ts). sendEmail always
   * passes one; without it this falls back to the env (house) Gmail.
   */
  sender?: GmailSender;
}

export interface GmailSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendEmailViaGmail({
  to,
  cc,
  subject,
  react,
  text,
  attachments,
  replyTo,
  fromName,
  sender,
}: GmailSendOptions): Promise<GmailSendResult> {
  for (const r of [...(Array.isArray(to) ? to : [to]), ...(cc ?? [])]) assertOutboundAllowed("email", r);
  const gmail = sender ? google.gmail({ version: "v1", auth: sender.auth }) : getGmailClient();

  if (!gmail) {
    console.warn("Gmail API not configured. Email not sent.");
    return { success: false, error: "Gmail service not configured" };
  }

  try {
    const html = await render(react);
    const recipients = Array.isArray(to) ? to : [to];
    const fromEmail = sender?.fromEmail ?? (process.env.GMAIL_USER_EMAIL || "noreply@example.com");
    const rawMessage = buildRawEmail({
      to: recipients,
      cc,
      fromName: fromName ?? sender?.fromName ?? houseBrandName(),
      fromEmail,
      replyTo,
      subject,
      html,
      text,
      attachments,
    });

    const encodedMessage = Buffer.from(rawMessage)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    const response = await gmail.users.messages.send({
      userId: "me",
      requestBody: { raw: encodedMessage },
    });

    console.log("Email sent via Gmail:", response.data.id);

    return {
      success: true,
      messageId: response.data.id || undefined,
    };
  } catch (error) {
    console.error("Failed to send email via Gmail:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
