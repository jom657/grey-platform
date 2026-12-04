import prisma from "@/lib/prisma";
import { parseAccentColor } from "@/lib/agencies/accent";
import { brandForAgency } from "@/lib/platform/brand";
import { agencyIdForContext, type SenderContext } from "@/lib/platform/sender";

export type AgencyBrand = { name: string; logoUrl: string | null };

/** Accent on client email headers. Agencies have no colour field, so it is one neutral colour for all. */
export const CLIENT_MAIL_ACCENT = "#0EA5E9";

/** The brand an agency's own staff and its clients see (agency brand, else the neutral platform brand). */
export async function getAgencyBrand(agencyId: string): Promise<AgencyBrand> {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { brandName: true, logoUrl: true },
  });
  return brandForAgency(agency);
}

/**
 * The brand a CLIENT user's portal shows (E2): the agency of their oldest portal
 * project (deterministic for a client of several agencies, and the same agency
 * their sign-in code comes from). No project → null (the neutral platform brand).
 */
export async function clientPortalBrand(userId: string): Promise<AgencyBrand | null> {
  const first = await prisma.project.findFirst({
    where: { clientUsers: { some: { id: userId } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { agencyId: true },
  });
  return first ? getAgencyBrand(first.agencyId) : null;
}

/**
 * An agency's brand by id, or null when unknown. For the public sign-in page,
 * call it only with an id from a verified brand token (verifyBrandToken in
 * ./brand-link.ts), never with a raw query value.
 */
export async function agencyBrandOrNull(agencyId: string | null | undefined): Promise<(AgencyBrand & { accent: string | null }) | null> {
  if (!agencyId) return null;
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { brandName: true, logoUrl: true, accentColor: true } });
  if (!agency) return null;
  let accent: string | null = null;
  try {
    accent = parseAccentColor(agency.accentColor);
  } catch {
    accent = null;
  }
  return { ...brandForAgency(agency), accent };
}

/**
 * The brand on a client email or page (E2): the agency the context resolves to
 * (client account → project → agency id, the same walk as pickSender). Unknown
 * → the neutral platform brand, never Magnet's.
 */
export async function brandForContext(ctx: SenderContext): Promise<AgencyBrand> {
  const agencyId = await agencyIdForContext(ctx);
  return agencyId ? getAgencyBrand(agencyId) : brandForAgency(null);
}
