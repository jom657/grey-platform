import { google } from "googleapis";
import { render } from "@react-email/components";
import type { ReactElement } from "react";

// Initialize OAuth2 client
function getGmailClient() {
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

// Build RFC 2822 formatted email
function buildRawEmail(
  to: string[],
  subject: string,
  html: string,
  text?: string
): string {
  const fromEmail = process.env.GMAIL_USER_EMAIL || "noreply@example.com";
  const boundary = `boundary_${Date.now()}`;

  const messageParts = [
    `From: MM Task Tracker <${fromEmail}>`,
    `To: ${to.join(", ")}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    text || "Please view this email in an HTML-capable client.",
    "",
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "",
    html,
    "",
    `--${boundary}--`,
  ];

  return messageParts.join("\r\n");
}

export interface GmailSendOptions {
  to: string | string[];
  subject: string;
  react: ReactElement;
  text?: string;
}

export interface GmailSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendEmailViaGmail({
  to,
  subject,
  react,
  text,
}: GmailSendOptions): Promise<GmailSendResult> {
  const gmail = getGmailClient();

  if (!gmail) {
    console.warn("Gmail API not configured. Email not sent.");
    return { success: false, error: "Gmail service not configured" };
  }

  try {
    // Render React Email component to HTML
    const html = await render(react);

    // Build raw email message
    const recipients = Array.isArray(to) ? to : [to];
    const rawMessage = buildRawEmail(recipients, subject, html, text);

    // Encode to base64url
    const encodedMessage = Buffer.from(rawMessage)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    // Send via Gmail API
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
