import { sendEmail, getAppUrl, type EmailContext, type SendEmailResult } from "@/lib/email";
import { ClientInviteEmail } from "@/lib/email-templates";
import { brandForContext } from "@/lib/platform/agency-brand";
import { agencyIdForContext } from "@/lib/platform/sender";
import { signBrandToken } from "@/lib/platform/brand-link";

// Join project names into a human-friendly label for the welcome email.
// "Acme" / "Acme and Brand" / "Acme, Brand, and Foo".
export function joinProjectNames(names: string[]): string {
  if (names.length === 0) return "your projects";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/**
 * Projects grouped by their agency (E2): a client on projects of two agencies
 * gets one welcome per agency, each in that agency's name. Groups keep the
 * input order (callers sort by name), so the choice is deterministic.
 */
export function groupProjectsByAgency<P extends { agencyId: string }>(projects: P[]): P[][] {
  const groups = new Map<string, P[]>();
  for (const p of projects) {
    const g = groups.get(p.agencyId);
    if (g) g.push(p);
    else groups.set(p.agencyId, [p]);
  }
  return [...groups.values()];
}

/**
 * Send the branded "Welcome to {agency} — your client portal" email to a CLIENT,
 * in the name of the agency the context resolves to (E2: brand, sender and
 * Reply-To all come from that agency). The portal link drops them on the
 * passwordless sign-in (`/client-login`) with their email pre-filled. Shared by
 * `inviteClient`, `createProject`, `addProjectClient` and the bearer-auth
 * `PUT /api/ext/projects/[id]/client` route so the paths can't drift.
 *
 * Nothing goes out until the agency's client email is on (sendEmail's gate).
 */
export async function sendClientWelcomeEmail(opts: {
  email: string;
  name?: string | null;
  projectNames: string[];
  /** The project (or client) the invite is for: the email goes as its agency. */
  context: Exclude<EmailContext, "team">;
}): Promise<SendEmailResult> {
  const agencyId = await agencyIdForContext(opts.context);
  // The link carries a signed brand token (agency + this address), so the
  // sign-in page shows this agency's brand; an unsigned value shows nothing.
  const token = agencyId ? signBrandToken(agencyId, opts.email) : null;
  const portalUrl =
    `${getAppUrl()}/client-login?email=${encodeURIComponent(opts.email)}` +
    (token ? `&b=${encodeURIComponent(token)}` : "");
  const brand = await brandForContext(opts.context);
  return sendEmail({
    to: opts.email,
    subject: `Welcome to ${brand.name} — your client portal`,
    react: ClientInviteEmail({
      recipientName: opts.name ?? undefined,
      projectName: joinProjectNames(opts.projectNames),
      portalUrl,
      agencyName: brand.name,
      brandName: brand.name,
      logoUrl: brand.logoUrl,
    }),
    context: opts.context,
  });
}
