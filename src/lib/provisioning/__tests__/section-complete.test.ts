import { sectionServiceToProvision } from "@/lib/provisioning/section-complete";
import { buildCatalogFromConstants, resolveStepGroups } from "@/lib/onboarding/catalog";

const catalog = buildCatalogFromConstants();

// Resolve a real SEO section so we use genuine step keys.
const services = [{ code: "SEO" as const, packageKey: "local-seo" }];
const seoGroup = resolveStepGroups(catalog, services).find((g) => g.key === "SEO")!;
const seoKeys = seoGroup.steps.map((s) => s.key);
const commonGroup = resolveStepGroups(catalog, services).find((g) => g.key === "common")!;

it("returns the code when every step in the section is terminal", () => {
  const terminal = new Set(seoKeys);
  const last = seoKeys[seoKeys.length - 1];
  expect(sectionServiceToProvision(catalog, last, services, (k) => terminal.has(k))).toBe("SEO");
});

it("returns null when a step in the section is still pending", () => {
  const terminal = new Set(seoKeys.slice(0, -1)); // last one not terminal
  const last = seoKeys[seoKeys.length - 1];
  expect(sectionServiceToProvision(catalog, last, services, (k) => terminal.has(k))).toBeNull();
});

it("returns null for a General (common) step even if terminal", () => {
  const commonKey = commonGroup.steps[0].key;
  expect(sectionServiceToProvision(catalog, commonKey, services, () => true)).toBeNull();
});

it("returns the code when the whole section was skipped (all terminal)", () => {
  const terminal = new Set(seoKeys); // skipped counts as terminal via isTerminal
  expect(sectionServiceToProvision(catalog, seoKeys[0], services, (k) => terminal.has(k))).toBe("SEO");
});
