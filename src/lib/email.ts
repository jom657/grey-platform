import { findWhiteLabelRecipients } from './agencies/recipients';
import { sendEmailViaGmail, type GmailAttachment } from './gmail';
import { assertOutboundAllowed } from './platform/outbound';
import { houseAgencySender, pickSenderKind, platformSender } from './platform/sender';

export type SendEmailAttachment = GmailAttachment;

export interface SendEmailOptions {
  to: string | string[];
  cc?: string[];
  subject: string;
  react: React.ReactElement;
  text?: string;
  attachments?: SendEmailAttachment[];
  replyTo?: string;
  /** Display name for mail to Magnet's own clients. The platform sender always uses the platform brand. */
  fromName?: string;
  /** Agency-facing mail (e.g. agency sign-in codes): only ever the platform grey sender. */
  platformOnly?: boolean;
}

export interface SendEmailResult {
  success: boolean;
  id?: string;
  error?: string;
  /** Not sent because every To address belongs to a white-label client. */
  blocked?: boolean;
}

/**
 * Send an email using Gmail API. The single guard against emailing a
 * white-label client: their addresses are dropped here, and if the lookup fails
 * nothing is sent, because a stray email would expose us to them.
 *
 * Then the sender (src/lib/platform/sender.ts): Magnet's own clients get mail in
 * Magnet's name (its own Gmail connection, else the grey account named Magnet);
 * everything else (team mail included) goes out as the platform grey account. No
 * sender → nothing is sent. There is no server-setting Gmail.
 */
export async function sendEmail({
  to,
  cc,
  subject,
  react,
  text,
  attachments,
  replyTo,
  fromName,
  platformOnly,
}: SendEmailOptions): Promise<SendEmailResult> {
  const toList = Array.isArray(to) ? to : [to];
  let blockedEmails: Set<string>;
  try {
    blockedEmails = await findWhiteLabelRecipients([...toList, ...(cc ?? [])]);
  } catch (err) {
    console.error('[email] recipient check failed, not sending:', err instanceof Error ? err.message : err);
    return { success: false, error: 'Could not check recipients, email not sent' };
  }

  if (blockedEmails.size > 0) {
    const allowed = (e: string) => !blockedEmails.has(e.trim().toLowerCase());
    const allowedTo = toList.filter(allowed);
    console.warn(`[email] dropped ${blockedEmails.size} white-label recipient(s)`);
    if (allowedTo.length === 0) {
      return { success: false, blocked: true, error: 'White label client: email not sent' };
    }
    to = allowedTo;
    cc = cc?.filter(allowed);
  }

  // Safe mode first, so a refused send never fetches a token either.
  const finalTo = Array.isArray(to) ? to : [to];
  for (const r of [...finalTo, ...(cc ?? [])]) assertOutboundAllowed('email', r);

  let kind: 'house' | 'platform';
  try {
    kind = platformOnly ? 'platform' : await pickSenderKind([...finalTo, ...(cc ?? [])]);
  } catch (err) {
    console.error('[email] sender check failed, not sending:', err instanceof Error ? err.message : err);
    return { success: false, error: 'Could not choose a sender, email not sent' };
  }
  let sender;
  try {
    sender = kind === 'house' ? await houseAgencySender() : await platformSender();
  } catch (err) {
    console.error('[email] sender failed, not sending:', err instanceof Error ? err.message : err);
    return { success: false, error: 'Could not reach the sender, email not sent' };
  }
  if (!sender) {
    console.warn(`[email] ${kind} sender not connected, email not sent`);
    return { success: false, error: kind === 'house' ? 'Agency sender not connected' : 'Platform sender not connected' };
  }

  const result = await sendEmailViaGmail({
    to,
    cc,
    subject,
    react,
    text,
    attachments,
    replyTo,
    // The platform sender never takes a caller's name: it may be Magnet's.
    fromName: kind === 'house' ? fromName : undefined,
    sender,
  });
  return {
    success: result.success,
    id: result.messageId,
    error: result.error,
  };
}

/**
 * Get the application base URL
 */
export function getAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || 'http://localhost:3000';
}

/**
 * Generate an unsubscribe URL for a user
 */
export function getUnsubscribeUrl(token: string): string {
  return `${getAppUrl()}/unsubscribe?token=${encodeURIComponent(token)}`;
}

/**
 * Generate a task URL
 */
export function getTaskUrl(projectId: string, taskId: string, subprojectId?: string): string {
  if (subprojectId) {
    return `${getAppUrl()}/projects/${projectId}/${subprojectId}?task=${taskId}`;
  }
  return `${getAppUrl()}/projects/${projectId}?task=${taskId}`;
}

/**
 * Generate a project URL
 */
export function getProjectUrl(projectId: string): string {
  return `${getAppUrl()}/projects/${projectId}`;
}
