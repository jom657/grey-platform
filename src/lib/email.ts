import { findWhiteLabelRecipients } from './agencies/recipients';
import { sendEmailViaGmail, type GmailAttachment } from './gmail';

export type SendEmailAttachment = GmailAttachment;

export interface SendEmailOptions {
  to: string | string[];
  cc?: string[];
  subject: string;
  react: React.ReactElement;
  text?: string;
  attachments?: SendEmailAttachment[];
  replyTo?: string;
  fromName?: string;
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

  const result = await sendEmailViaGmail({ to, cc, subject, react, text, attachments, replyTo, fromName });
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
