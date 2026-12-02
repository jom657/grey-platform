import { sendEmail, getAppUrl, type EmailContext } from "@/lib/email";
import { ClientInviteEmail } from "@/lib/email-templates";
import { houseBrandName } from "@/lib/platform/brand";

// Join project names into a human-friendly label for the welcome email.
// "Acme" / "Acme and Brand" / "Acme, Brand, and Foo".
export function joinProjectNames(names: string[]): string {
  if (names.length === 0) return "your projects";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/**
 * Send the branded "Welcome to {agency} — your client portal" email to a CLIENT.
 * The portal link drops them on the passwordless magic-link sign-in
 * (`/client-login`) with their email pre-filled. Shared by the admin
 * `inviteClient` action and the bearer-auth `PUT /api/ext/projects/[id]/client`
 * route (notify:true) so the two paths can't drift.
 *
 * Sending is a silent no-op when Gmail OAuth env vars are unset (see sendEmail).
 */
export async function sendClientWelcomeEmail(opts: {
  email: string;
  name?: string | null;
  projectNames: string[];
  /** The project (or client) the invite is for: the email goes as its agency (Task E1). */
  context: Exclude<EmailContext, "team">;
}): Promise<void> {
  const portalUrl = `${getAppUrl()}/client-login?email=${encodeURIComponent(opts.email)}`;
  const agencyName = process.env.AGENCY_NAME ?? houseBrandName();
  await sendEmail({
    to: opts.email,
    subject: `Welcome to ${agencyName} — your client portal`,
    react: ClientInviteEmail({
      recipientName: opts.name ?? undefined,
      projectName: joinProjectNames(opts.projectNames),
      portalUrl,
      agencyName,
    }),
    context: opts.context,
  });
}
