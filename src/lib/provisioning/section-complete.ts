import { resolveStepGroups, type Catalog, type ServiceSelection } from "@/lib/onboarding/catalog";

/**
 * Decide whether addressing `stepKey` has just completed a *service* section.
 * A section is complete when every step in it is terminal (the caller's
 * `isTerminal` returns true — COMPLETED or SKIPPED). Returns the group key
 * (ServiceCode) to provision, or null (the "General"/common group never
 * provisions). Pure — no DB, no side effects.
 */
export function sectionServiceToProvision(
  catalog: Catalog,
  stepKey: string,
  services: ServiceSelection[],
  isTerminal: (key: string) => boolean,
): string | null {
  const groups = resolveStepGroups(catalog, services);
  const group = groups.find((g) => g.steps.some((s) => s.key === stepKey));
  if (!group || group.key === "common") return null;
  const allTerminal = group.steps.every((s) => isTerminal(s.key));
  return allTerminal ? group.key : null;
}
