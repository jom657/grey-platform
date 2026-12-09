// The writes behind an agency's own settings, shared by the team actions (src/actions/agencies.ts,
// agency-playbook.ts, intake.ts) and the portal actions (src/actions/portal-agency-settings.ts), so
// there is one copy of the rules. Authorization is the caller's job; the agency id is never read here
// from user input. Agency is a platform-only model: read/write it with prisma, not tenantDb.
import { parseAccentColor } from "@/lib/agencies/accent";
import prisma from "@/lib/prisma";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { saveAgencyPlaybook as savePlaybookRow, type AgencyPlaybook } from "@/lib/agencies/playbook";
import { rotateIntakeLink as rotateLink } from "@/lib/intake/links";

export type SettingsResult = { ok: true } | { ok: false; error: string };

export const REPLY_TO_RE = /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/;

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const clean = (v: string | null | undefined): string | null => v?.trim() || null;

export type BrandFieldsInput = {
  brandName?: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  reportEmail?: string | null;
  replyToEmail?: string | null;
};

/**
 * Update the fields an agency may edit about itself. `extra.name` is the internal name: only the
 * team action passes it (the portal never does).
 */
export async function updateAgencyBrandFields(
  agencyId: string,
  input: BrandFieldsInput,
  extra: { name?: string } = {},
): Promise<SettingsResult> {
  const data: {
    name?: string;
    brandName?: string;
    logoUrl?: string | null;
    reportEmail?: string | null;
    replyToEmail?: string | null;
    accentColor?: string | null;
  } = {};
  if (extra.name !== undefined) {
    const name = clean(extra.name);
    if (!name) return { ok: false, error: "Agency name is required" };
    data.name = name;
  }
  if (input.brandName !== undefined) {
    const brandName = clean(input.brandName);
    if (!brandName) return { ok: false, error: "Brand name is required" };
    data.brandName = brandName;
  }
  if (input.logoUrl !== undefined) {
    const logo = clean(input.logoUrl);
    if (logo && !isHttpUrl(logo)) return { ok: false, error: "Enter a logo link starting with http:// or https://" };
    data.logoUrl = logo;
  }
  if (input.reportEmail !== undefined) data.reportEmail = clean(input.reportEmail);
  if (input.replyToEmail !== undefined) {
    // Written into the Reply-To header of client email (Task E1): one plain address.
    const replyTo = clean(input.replyToEmail)?.toLowerCase() ?? null;
    if (replyTo && !REPLY_TO_RE.test(replyTo)) return { ok: false, error: "Enter a valid reply-to email address" };
    data.replyToEmail = replyTo;
  }
  if (input.accentColor !== undefined) {
    try {
      data.accentColor = parseAccentColor(input.accentColor);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  try {
    await prisma.agency.update({ where: { id: agencyId }, data });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "An agency with that name already exists" };
    }
    throw e;
  }
  // A reply-to is the Fix for "client email off": re-check it now.
  if (input.replyToEmail !== undefined) await reconcileAfterFix([`sender:${agencyId}`]);
  return { ok: true };
}

export type AgencyPlaybookInput = unknown;

/** Validate and save the agent playbook, recording who saved it. Throws when the input is invalid (callers turn that into a message). */
export async function saveAgencyPlaybook(agencyId: string, input: AgencyPlaybookInput, actorUserId: string): Promise<AgencyPlaybook> {
  const user = await prisma.user.findUnique({ where: { id: actorUserId }, select: { name: true, email: true } });
  return savePlaybookRow(agencyId, input, user?.name || user?.email || "Team");
}

export async function rotateIntakeLink(agencyId: string): Promise<{ url: string }> {
  return rotateLink(agencyId);
}

/** Keep only well-formed `GROUP:key` offering ids, de-duplicated, at most 50. */
export async function setIntakeOfferings(agencyId: string, offerings: string[]): Promise<SettingsResult> {
  const clean = [...new Set((offerings ?? []).filter((o) => typeof o === "string" && /^[A-Z0-9_]+:[\w-]+$/.test(o)))].slice(0, 50);
  await prisma.agency.update({ where: { id: agencyId }, data: { intakeOfferings: clean } });
  return { ok: true };
}
