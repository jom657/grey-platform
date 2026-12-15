import "server-only";
import prisma from "@/lib/prisma";
import type { Catalog } from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { swapAccessEmail } from "@/lib/platform/access-email";
import {
  ALWAYS_REQUIRED,
  DEFAULT_COMMON_FIELDS,
  commonCandidates,
  parseAgencyIntakeForm,
  type AgencyIntakeForm,
  type BasicForm,
  type BasicFormField,
} from "./basic-form-shared";

// Server side of the basic client start form. Pure parts (constants, types,
// schema, parse) live in basic-form-shared.ts so client components can import
// them; everything here is re-exported so server imports keep working.
export * from "./basic-form-shared";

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
