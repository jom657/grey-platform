const loadCatalog = jest.fn();
jest.mock("@/lib/onboarding/load-catalog", () => ({ loadCatalog }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {}, prisma: {} }));

import { buildCatalogFromConstants, type Catalog } from "@/lib/onboarding/catalog";
import { loadIntakeCatalog } from "../catalog";
import { DEFAULT_COMMON_FIELDS, EMPTY_INTAKE_FORM, buildBasicForm, formIsUsable } from "../basic-form";

it("uses the built-in questions while the database has none, so the form works unseeded", async () => {
  loadCatalog.mockResolvedValue({ groups: [], offeringsByGroup: {}, sectionsByKey: {}, commonSectionKeys: [] } as Catalog);
  const form = buildBasicForm(await loadIntakeCatalog(), [], EMPTY_INTAKE_FORM);
  expect(formIsUsable(form)).toBe(true);
  expect(form.fields.map((f) => f.key)).toEqual([...DEFAULT_COMMON_FIELDS]);
  expect(JSON.stringify(form)).not.toMatch(/magnet/i);
});

it("uses the database's catalog once it has the always-asked questions", async () => {
  const seeded = buildCatalogFromConstants();
  loadCatalog.mockResolvedValue(seeded);
  await expect(loadIntakeCatalog()).resolves.toBe(seeded);
});
