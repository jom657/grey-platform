import { z } from "zod";
import type { Catalog, FieldDef } from "@/lib/onboarding/catalog";

// The basic client start form: the platform's common questions (a short list
// chosen in SystemSettings.intakeCommonFields) merged with one agency's
// changes (Agency.intakeForm): hide, require, add custom questions, intro text.
// No server imports here: client components import from this file.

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

/**
 * Whether the built form has both always-asked fields. It doesn't when the catalog
 * is empty (not seeded, or a read error); the public page then shows as not available.
 */
export function formIsUsable(form: BasicForm): boolean {
  const keys = new Set(form.fields.map((f) => f.key));
  return ALWAYS_REQUIRED.every((k) => keys.has(k));
}
