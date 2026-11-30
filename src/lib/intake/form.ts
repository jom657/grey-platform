import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { resolveStepGroups, type ServiceSelection, type StepDef } from "@/lib/onboarding/catalog";
import { swapAccessEmail } from "@/lib/platform/access-email";

// What the public intake form shows for one agency: the General basics plus
// the steps of the offerings the visitor picked, limited to the offerings the
// agency put on its form ("CODE:packageKey" entries in Agency.intakeOfferings).

export interface IntakeForm {
  offerings: { code: string; packageKey: string; label: string }[];
  groups: { key: string; label: string; steps: StepDef[] }[];
}

/** The posted offerings the agency actually offers, as service selections. */
export function allowedSelections(agency: { intakeOfferings: string[] }, posted: string[]): ServiceSelection[] {
  const allowed = new Set(agency.intakeOfferings);
  const seen = new Set<string>();
  const out: ServiceSelection[] = [];
  for (const p of posted ?? []) {
    if (typeof p !== "string" || !allowed.has(p) || seen.has(p)) continue;
    const [code, packageKey] = p.split(":");
    if (!code || !packageKey) continue;
    seen.add(p);
    out.push({ code, packageKey });
  }
  return out;
}

export async function buildIntakeForm(agency: { intakeOfferings: string[] }, posted: string[]): Promise<IntakeForm> {
  const catalog = await loadCatalog();
  const offerings: IntakeForm["offerings"] = [];
  for (const entry of agency.intakeOfferings) {
    const [code, packageKey] = entry.split(":");
    const offering = catalog.offeringsByGroup[code]?.find((o) => o.key === packageKey);
    if (!offering) continue;
    const group = catalog.groups.find((g) => g.key === code);
    if (group?.internalOnly) continue;
    offerings.push({ code, packageKey, label: group ? `${group.label}: ${offering.label}` : offering.label });
  }
  const groups = resolveStepGroups(catalog, allowedSelections(agency, posted)).map((g) => ({
    key: g.key,
    label: g.label,
    steps: g.steps.map((s) => ({ ...s, fields: s.fields.map(swapAccessEmail) })),
  }));
  return { offerings, groups };
}
