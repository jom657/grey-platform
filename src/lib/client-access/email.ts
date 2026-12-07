// "Email link" on the Access panel (spec "Email link"): the access page link to the client's
// contact email (cc: ccEmails), in the agency's name. A team member clicked it, so it is
// kind "requested" (the 7-day notice doesn't hold it); sendEmail still needs a sender
// (pickSender), obeys OUTBOUND_MODE (throws OutboundBlockedError when refused) and
// findBlockedRecipients. Callers authorize the agency's ownership of the client first.
import prisma from "@/lib/prisma";
import { sendEmail, type SendEmailResult } from "@/lib/email";
import { ClientAccessLinkEmail } from "@/lib/email-templates";
import { brandForContext } from "@/lib/platform/agency-brand";
import { loadAccessItems } from "./items";
import type { AccessItemKey } from "./types";

export const NO_CONTACT_EMAIL = "Add a contact email for this client first";

const EMAIL_LABEL: Record<AccessItemKey, string> = {
  GBP: "Google Business Profile",
  GSC: "Search Console",
  GA: "Google Analytics",
  ADS: "Google Ads",
  WORDPRESS: "website",
};

/** The rows the client is asked for: offered by the agency, not turned off or marked not used. */
async function askedServices(agencyId: string, clientAccountId: string): Promise<string[]> {
  const views = await loadAccessItems(agencyId, clientAccountId);
  return views.filter((v) => v.state !== "OFF" && v.state !== "SKIPPED").map((v) => EMAIL_LABEL[v.item]);
}

export async function sendAccessLinkEmail(clientAccountId: string, url: string): Promise<SendEmailResult> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agencyId: true, contactEmail: true, ccEmails: true, contactName: true, businessName: true },
  });
  if (!client) return { success: false, error: "Client not found" };
  const to = client.contactEmail?.trim();
  if (!to) return { success: false, error: NO_CONTACT_EMAIL };
  const cc = [...new Set((client.ccEmails ?? []).map((e) => e.trim()).filter((e) => e && e.toLowerCase() !== to.toLowerCase()))];

  const services = await askedServices(client.agencyId, clientAccountId);
  const context = { clientAccountId, kind: "requested" as const };
  const brand = await brandForContext(context);
  return sendEmail({
    to,
    cc: cc.length ? cc : undefined,
    subject: `${brand.name} needs a few accesses to start on your account`,
    react: ClientAccessLinkEmail({
      recipientName: client.contactName?.trim().split(/\s+/)[0] || null,
      businessName: client.businessName,
      accessUrl: url,
      agencyName: brand.name,
      logoUrl: brand.logoUrl,
      services,
    }),
    context,
  });
}
