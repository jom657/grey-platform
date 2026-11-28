import { buildCatalogFromConstants } from "@/lib/onboarding/catalog";

const catalog = buildCatalogFromConstants();
jest.mock("@/lib/onboarding/load-catalog", () => ({ loadCatalog: jest.fn(async () => catalog) }));

import { allowedSelections, buildIntakeForm } from "@/lib/intake/form";

const seo = catalog.offeringsByGroup.SEO?.[0];
const other = Object.entries(catalog.offeringsByGroup).find(([code]) => code !== "SEO")?.[1]?.[0];
const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
});

it("with no offerings, shows only the General group", async () => {
  const form = await buildIntakeForm({ intakeOfferings: [] }, []);
  expect(form.groups.map((g) => g.key)).toEqual(["common"]);
  expect(form.offerings).toEqual([]);
});

it("lists the agency's offerings and adds the chosen one's steps", async () => {
  const form = await buildIntakeForm({ intakeOfferings: [`SEO:${seo.key}`] }, [`SEO:${seo.key}`]);
  expect(form.offerings).toEqual([{ code: "SEO", packageKey: seo.key, label: expect.any(String) }]);
  expect(form.groups.map((g) => g.key)).toEqual(["common", "SEO"]);
});

it("ignores a posted offering the agency doesn't offer", async () => {
  expect(other).toBeDefined();
  const posted = [`${other!.code}:${other!.key}`, `SEO:${seo.key}`];
  expect(allowedSelections({ intakeOfferings: [`SEO:${seo.key}`] }, posted)).toEqual([{ code: "SEO", packageKey: seo.key }]);
  const form = await buildIntakeForm({ intakeOfferings: [`SEO:${seo.key}`] }, posted);
  expect(form.groups.map((g) => g.key)).not.toContain(other!.code);
});

it("never shows the house agency's grant-access address", async () => {
  process.env.PLATFORM_ACCESS_EMAIL = "info@platform.example";
  const all = Object.values(catalog.offeringsByGroup).flat().map((o) => `${o.code}:${o.key}`);
  const form = await buildIntakeForm({ intakeOfferings: all }, all);
  const text = JSON.stringify(form);
  expect(text).not.toMatch(/magnetmarketingseo/i);
  if (/grantTo/.test(text)) expect(text).toContain("info@platform.example");
});
