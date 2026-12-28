import "server-only";
import { buildCatalogFromConstants, type Catalog } from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { ALWAYS_REQUIRED, commonCandidates } from "./basic-form-shared";

/**
 * The catalog the start form reads its common questions from: the database's, or the built-in
 * one while the database has none (never seeded, or the read failed), so the form works on a
 * new database without a setup step. Only the start form falls back; service pickers and the
 * onboarding builder keep reading loadCatalog().
 */
export async function loadIntakeCatalog(): Promise<Catalog> {
  const catalog = await loadCatalog();
  const keys = new Set(commonCandidates(catalog).map((f) => f.key));
  return ALWAYS_REQUIRED.every((k) => keys.has(k)) ? catalog : buildCatalogFromConstants();
}
