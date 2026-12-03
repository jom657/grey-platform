import { clientEmailGate } from './agencies/client-email-notice';
import { findBlockedRecipients } from './agencies/recipients';
import { sendEmailViaGmail, type GmailAttachment } from './gmail';
import { assertOutboundAllowed } from './platform/outbound';
import { agencyIdForContext, hasSenderContext, pickSender, platformSender, type SenderContext } from './platform/sender';

export type SendEmailAttachment = GmailAttachment;

/**
 * Team email marker: mail to the platform team or to agency staff (notifications,
 * digests, team and agency sign-in codes). Goes out only from the grey account in
 * the platform's name, never an agency's Gmail.
 */
export const TEAM_EMAIL = 'team' as const;

/**
 * Who an email is for. Client-facing mail names the client account, project or
 * agency it is about, and the sender is that agency (pickSender); team mail says
 * TEAM_EMAIL. Required, so a client send can't go out without an agency.
 */
export type EmailContext = SenderContext | typeof TEAM_EMAIL;

export interface SendEmailOptions {
  to: string | string[];
  cc?: string[];
  subject: string;
  react: React.ReactElement;
  text?: string;
  attachments?: SendEmailAttachment[];
  context: EmailContext;
}

export interface SendEmailResult {
  success: boolean;
  id?: string;
  error?: string;
  /** Not sent because every To address is another agency's client (or a client on team mail). */
  blocked?: boolean;
  /** Not sent because there is no sender for it (pickSender NONE, or no platform sender for team mail). */
  noSender?: boolean;
}

/**
 * Send an email using Gmail API. Order (Task E2):
 * 1. context: client mail names its client/project/agency, team mail TEAM_EMAIL;
 * 2. recipients: another agency's client (or any client on team mail) is
 *    dropped (findBlockedRecipients); a failed lookup sends nothing;
 * 3. OUTBOUND_MODE (safe mode), before any token is fetched;
 * 4. the sender, from `context`, never from the recipients: client mail in its
 *    agency's name (pickSender: the agency's own Gmail, else the grey account
 *    with the agency's brand and Reply-To; NONE → nothing sent, no fallback),
 *    team mail from the grey account in the platform's name;
 * 5. client mail only, clientEmailGate: "automatic" mail (the default) needs
 *    the agency's client email on (reply-to set, 7-day notice over);
 *    "requested" mail (context.kind: sign-in codes, resets, clicked invites)
 *    only needs the sender from step 4.
 * There is no server-setting Gmail.
 */
export async function sendEmail({
  to,
  cc,
  subject,
  react,
  text,
  attachments,
  context,
}: SendEmailOptions): Promise<SendEmailResult> {
  const team = context === TEAM_EMAIL;
  if (!team && !hasSenderContext(context)) {
    console.error('[email] client email without a context (client, project or agency), not sending');
    return { success: false, error: 'No email context, email not sent' };
  }

  const toList = Array.isArray(to) ? to : [to];
  let blockedEmails: Set<string>;
  try {
    // The agency this client mail goes out as (null = team mail), from the
    // context only. An unknown client/project sends nothing.
    const sendingAgencyId = team ? null : await agencyIdForContext(context);
    if (!team && !sendingAgencyId) {
      console.warn('[email] client or project not found, not sending');
      return { success: false, error: 'Client or project not found' };
    }
    blockedEmails = await findBlockedRecipients([...toList, ...(cc ?? [])], sendingAgencyId);
  } catch (err) {
    console.error('[email] recipient check failed, not sending:', err instanceof Error ? err.message : err);
    return { success: false, error: 'Could not check recipients, email not sent' };
  }

  if (blockedEmails.size > 0) {
    const allowed = (e: string) => !blockedEmails.has(e.trim().toLowerCase());
    const allowedTo = toList.filter(allowed);
    console.warn(`[email] dropped ${blockedEmails.size} recipient(s) who are another agency's client`);
    if (allowedTo.length === 0) {
      return { success: false, blocked: true, error: "Another agency's client: email not sent" };
    }
    to = allowedTo;
    cc = cc?.filter(allowed);
  }

  // Safe mode first, so a refused send never fetches a token either.
  const finalTo = Array.isArray(to) ? to : [to];
  for (const r of [...finalTo, ...(cc ?? [])]) assertOutboundAllowed('email', r);

  let sender;
  let replyTo: string | undefined;
  try {
    if (team) {
      sender = await platformSender();
      if (!sender) {
        console.warn('[email] platform sender not connected, email not sent');
        return { success: false, error: 'Platform sender not connected', noSender: true };
      }
    } else {
      const picked = await pickSender(context);
      if (picked.kind === 'NONE') {
        console.warn(`[email] no agency sender (${picked.reason}), email not sent`);
        return { success: false, error: picked.reason, noSender: true };
      }
      // Automatic client email is on only after the agency's 7-day notice (E2);
      // requested mail (codes, resets, clicked invites) isn't held by it.
      const gate = await clientEmailGate(picked, context.kind ?? 'automatic');
      if (!gate.open) {
        console.warn(`[email] client email not on for this agency (${gate.reason}), email not sent`);
        return { success: false, error: gate.reason };
      }
      sender = picked.sender;
      replyTo = picked.replyTo;
    }
  } catch (err) {
    console.error('[email] sender failed, not sending:', err instanceof Error ? err.message : err);
    return { success: false, error: 'Could not reach the sender, email not sent' };
  }

  // The display name is the sender's: the agency's brand or the platform's.
  const result = await sendEmailViaGmail({ to, cc, subject, react, text, attachments, replyTo, sender });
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
