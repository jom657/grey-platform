import { z } from "zod";
import prisma from "@/lib/prisma";
import type { Catalog, FieldDef } from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { swapAccessEmail } from "@/lib/platform/access-email";

// The basic client start form: the platform's common questions (a short list
// chosen in SystemSettings.intakeCommonFields) merged with one agency's
// changes (Agency.intakeForm): hide, require, add custom questions, intro text.

export const DEFAULT_COMMON_FIELDS = [
  "companyName",
  "clientName",
  "businessEmail",
  "businessPhone",
  "website",
  "businessAddress",
  "serviceArea",
  "businessDescription",
  "primaryGoal",
] as const;

/** Always on the form and always required, whatever the platform or agency says. */
export const ALWAYS_REQUIRED = ["companyName", "businessEmail"] as const;

export const CUSTOM_TYPES = ["text", "textarea", "select", "boolean"] as const;

export const MAX_CUSTOM_QUESTIONS = 15;

export interface CustomQuestion {
  id: string;
  label: string;
  type: (typeof CUSTOM_TYPES)[number];
  options?: string[];
  required?: boolean;
  help?: string;
}

export interface AgencyIntakeForm {
  hidden: string[];
  required: string[];
  custom: CustomQuestion[];
  intro?: string;
}

export const EMPTY_INTAKE_FORM: AgencyIntakeForm = { hidden: [], required: [], custom: [] };

const customQuestionSchema = z
  .object({
    id: z.string().regex(/^c_[a-z0-9]{10}$/),
    label: z.string().min(1).max(200),
    type: z.enum(CUSTOM_TYPES),
    options: z.array(z.string().min(1).max(80)).optional(),
    required: z.boolean().optional(),
    help: z.string().max(300).optional(),
  })
  .superRefine((q, ctx) => {
    if (q.type === "select") {
      const n = q.options?.length ?? 0;
      if (n < 2 || n > 12) ctx.addIssue({ code: "custom", path: ["options"], message: "A select needs 2 to 12 options" });
    } else if (q.options && q.options.length > 0) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Only a select carries options" });
    }
  });

export const agencyIntakeFormSchema: z.ZodType<AgencyIntakeForm> = z.object({
  hidden: z.array(z.string()),
  required: z.array(z.string()),
  custom: z.array(customQuestionSchema).max(MAX_CUSTOM_QUESTIONS),
  intro: z.string().max(300).optional(),
});

/** Stored data that no longer fits the schema reads as no customisation. Never throws. */
export function parseAgencyIntakeForm(raw: unknown): AgencyIntakeForm {
  const parsed = agencyIntakeFormSchema.safeParse(raw);
  return parsed.success ? parsed.data : EMPTY_INTAKE_FORM;
}

export interface BasicFormField extends FieldDef {
  custom: boolean;
}
export interface BasicForm {
  intro: string | null;
  fields: BasicFormField[];
}

/** All fields of the catalog's always-included sections, in catalog order (file / grant-access types left out). */
export function commonCandidates(catalog: Catalog): FieldDef[] {
  return catalog.commonSectionKeys
    .flatMap((key) => catalog.sectionsByKey[key]?.fields ?? [])
    .filter((f) => f.type !== "file" && f.type !== "grant-access");
}

export function buildBasicForm(catalog: Catalog, commonKeys: string[], agencyForm: AgencyIntakeForm): BasicForm {
  const candidates = new Map(commonCandidates(catalog).map((f) => [f.key, f]));
  const always = new Set<string>(ALWAYS_REQUIRED);
  const wanted = commonKeys.length > 0 ? commonKeys : [...DEFAULT_COMMON_FIELDS];

  const keys: string[] = [];
  for (const key of wanted) if (candidates.has(key) && !keys.includes(key)) keys.push(key);
  const missing = ALWAYS_REQUIRED.filter((k) => candidates.has(k) && !keys.includes(k));
  keys.unshift(...missing);

  const hidden = new Set(agencyForm.hidden);
  const agencyRequired = new Set(agencyForm.required);

  const fields: BasicFormField[] = keys
    .filter((key) => always.has(key) || !hidden.has(key))
    .map((key) => {
      const field = candidates.get(key)!;
      return {
        ...swapAccessEmail(field),
        required: field.required === true || agencyRequired.has(key) || always.has(key),
        custom: false,
      };
    });

  for (const q of agencyForm.custom) {
    fields.push({
      key: q.id,
      label: q.label,
      type: q.type,
      ...(q.options ? { options: q.options } : {}),
      ...(q.help ? { help: q.help } : {}),
      required: q.required === true,
      custom: true,
    });
  }

  return { intro: agencyForm.intro?.trim() ? agencyForm.intro : null, fields };
}

/** Reads SystemSettings.intakeCommonFields + the catalog; agency.intakeForm is parsed here. */
export async function loadBasicIntakeForm(agency: { intakeForm: unknown }): Promise<BasicForm> {
  const [catalog, settings] = await Promise.all([
    loadCatalog(),
    prisma.systemSettings.findUnique({ where: { id: "singleton" }, select: { intakeCommonFields: true } }),
  ]);
  return buildBasicForm(catalog, settings?.intakeCommonFields ?? [], parseAgencyIntakeForm(agency.intakeForm));
}
