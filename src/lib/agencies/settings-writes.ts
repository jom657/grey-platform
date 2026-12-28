// The writes behind an agency's own settings, shared by the team actions (src/actions/agencies.ts,
// agency-playbook.ts, intake.ts) and the portal actions (src/actions/portal-agency-settings.ts), so
// there is one copy of the rules. Authorization is the caller's job; the agency id is never read here
// from user input. Agency is a platform-only model: read/write it with prisma, not tenantDb.
import { parseAccentColor } from "@/lib/agencies/accent";
import prisma from "@/lib/prisma";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { saveAgencyPlaybook as savePlaybookRow, type AgencyPlaybook } from "@/lib/agencies/playbook";
import { rotateIntakeLink as rotateLink } from "@/lib/intake/links";
import { randomBytes } from "crypto";
import { loadIntakeCatalog } from "@/lib/intake/catalog";
import {
  ALWAYS_REQUIRED,
  MAX_CUSTOM_QUESTIONS,
  agencyIntakeFormSchema,
  commonCandidates,
  parseAgencyIntakeForm,
} from "@/lib/intake/basic-form";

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
export async function saveAgencyPlaybook(
  agencyId: string,
  input: AgencyPlaybookInput,
  actorUserId: string,
  expectedUpdatedAt?: string | null,
): Promise<AgencyPlaybook> {
  const user = await prisma.user.findUnique({ where: { id: actorUserId }, select: { name: true, email: true } });
  return savePlaybookRow(agencyId, input, user?.name || user?.email || "Team", expectedUpdatedAt);
}

export async function rotateIntakeLink(agencyId: string): Promise<{ url: string }> {
  return rotateLink(agencyId);
}

export type IntakeFormInput = {
  hidden: string[];
  required: string[];
  intro?: string;
  custom: { id?: string; label: string; type: string; options?: string[]; required?: boolean; help?: string }[];
};

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
function newQuestionId(): string {
  const bytes = randomBytes(10);
  return "c_" + Array.from(bytes, (b) => ID_CHARS[b % ID_CHARS.length]).join("");
}

function cleanOptions(options: string[] | undefined): string[] | undefined {
  if (!Array.isArray(options)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const o of options) {
    const t = typeof o === "string" ? o.trim() : "";
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

/** Plain wording for the common schema failures; zod's own messages never reach the editor. */
function intakeFormErrorText(
  issue: { code: string; path: PropertyKey[] } | undefined,
  custom: { options?: string[] }[]
): string {
  const path = issue?.path ?? [];
  if (path.length === 1 && path[0] === "custom" && issue?.code === "too_big") return `You can add up to ${MAX_CUSTOM_QUESTIONS} questions`;
  if (path[0] === "custom" && path[2] === "label" && issue?.code === "too_small") return "Each question needs a label";
  if (path[0] === "custom" && path[2] === "options" && (custom[Number(path[1])]?.options?.length ?? 0) < 2) {
    return "A pick-one question needs at least 2 options";
  }
  return "Check the form and try again";
}

/**
 * Save an agency's start-form customisation. Ids the server didn't issue are replaced, always-asked
 * questions can't be hidden, and keys that aren't common questions are dropped. The caller revalidates.
 */
export async function setIntakeFormConfig(agencyId: string, input: IntakeFormInput): Promise<SettingsResult> {
  const [row, catalog] = await Promise.all([
    prisma.agency.findUnique({ where: { id: agencyId }, select: { intakeForm: true } }),
    loadIntakeCatalog(),
  ]);
  if (!row) return { ok: false, error: "Not found" };
  const storedIds = new Set(parseAgencyIntakeForm(row.intakeForm).custom.map((q) => q.id));
  const candidates = new Set(commonCandidates(catalog).map((f) => f.key));
  const always = new Set<string>(ALWAYS_REQUIRED);
  const keep = (keys: unknown, drop: (k: string) => boolean) =>
    [...new Set((Array.isArray(keys) ? keys : []).filter((k): k is string => typeof k === "string" && candidates.has(k) && !drop(k)))];

  const usedIds = new Set<string>();
  const custom = (Array.isArray(input.custom) ? input.custom : []).map((q) => {
    // Options belong only to a pick-one question; elsewhere they are dropped, not refused.
    const options = q.type === "select" ? cleanOptions(q.options) : undefined;
    const help = q.help?.trim();
    // A stored id is kept once; a repeat (or an id the server never issued) gets a new one.
    let id = q.id && storedIds.has(q.id) && !usedIds.has(q.id) ? q.id : newQuestionId();
    while (usedIds.has(id)) id = newQuestionId();
    usedIds.add(id);
    return {
      id,
      label: String(q.label ?? "").trim(),
      type: q.type,
      ...(options && options.length > 0 ? { options } : {}),
      ...(q.required ? { required: true } : {}),
      ...(help ? { help } : {}),
    };
  });
  const intro = typeof input.intro === "string" ? input.intro.trim() : "";

  const parsed = agencyIntakeFormSchema.safeParse({
    hidden: keep(input.hidden, (k) => always.has(k)),
    required: keep(input.required, () => false),
    custom,
    ...(intro ? { intro } : {}),
  });
  if (!parsed.success) return { ok: false, error: intakeFormErrorText(parsed.error.issues[0], custom) };
  await prisma.agency.update({ where: { id: agencyId }, data: { intakeForm: parsed.data as object } });
  return { ok: true };
}
