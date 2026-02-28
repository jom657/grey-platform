import { sendEmailViaGmail } from './gmail';

export interface SendEmailOptions {
  to: string | string[];
  subject: string;
  react: React.ReactElement;
  text?: string;
}

export interface SendEmailResult {
  success: boolean;
  id?: string;
  error?: string;
}

/**
 * Send an email using Gmail API
 */
export async function sendEmail({
  to,
  subject,
  react,
  text,
}: SendEmailOptions): Promise<SendEmailResult> {
  const result = await sendEmailViaGmail({ to, subject, react, text });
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
