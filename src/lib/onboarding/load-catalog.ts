import "server-only";
import { cache } from "react";
import prisma from "@/lib/prisma";
import type { BillingCadence, Catalog } from "@/lib/onboarding/catalog";
import { assembleCatalog, type RawCatalog } from "@/lib/onboarding/assemble-catalog";

async function readCatalog(includeRetired = false): Promise<Catalog> {
  // When includeRetired is true we load every row (retired too) so a retired
  // form/question still resolves by key — used only to render a client's
  // already-answered-but-now-retired fields read-only. The active path stays
  // strictly `retiredAt: null`.
  const activeOnly = includeRetired ? {} : { retiredAt: null };
  const [groups, sections, offerings] = await Promise.all([
    prisma.serviceGroup.findMany({ where: activeOnly }),
    prisma.formSection.findMany({
      where: activeOnly,
      include: { questions: { where: activeOnly } },
    }),
    prisma.offering.findMany({
      where: activeOnly,
      include: { sections: { include: { section: true } } },
    }),
  ]);

  const groupKeyById = new Map(groups.map((g) => [g.id, g.key]));

  const raw: RawCatalog = {
    groups: groups.map((g) => ({
      key: g.key,
      label: g.label,
      blurb: g.blurb,
      defaultCadence: g.defaultCadence as BillingCadence,
      internalOnly: g.internalOnly,
      position: g.position,
    })),
    sections: sections.map((s) => ({
      key: s.key,
      title: s.title,
      description: s.description,
      alwaysInclude: s.alwaysInclude,
      position: s.position,
      questions: s.questions.map((q) => ({
        key: q.key,
        label: q.label,
        type: q.type as string,
        help: q.help,
        placeholder: q.placeholder,
        required: q.required,
        options: q.options,
        link: q.link,
        frontPageKey: q.frontPageKey,
        instructions: q.instructions,
        grantTo: q.grantTo,
        position: q.position,
      })),
    })),
    offerings: offerings.map((o) => ({
      code: groupKeyById.get(o.groupId) ?? "",
      key: o.key,
      label: o.label,
      blurb: o.blurb,
      priceCents: o.priceCents,
      priceLabel: o.priceLabel,
      cadence: o.cadence as BillingCadence | null,
      position: o.position,
      sectionKeys: [...o.sections]
        .sort((a, b) => a.position - b.position)
        .filter((os) => includeRetired || os.section.retiredAt == null)
        .map((os) => os.section.key),
    })),
    commonSectionKeys: sections
      .filter((s) => s.alwaysInclude)
      .sort((a, b) => a.position - b.position)
      .map((s) => s.key),
  };

  return assembleCatalog(raw);
}

// loadCatalog runs in the root dashboard layout, so a failed read must not take
// down every page. On error, serve an empty catalog: service pickers/wizard
// render empty, but the rest of the dashboard stays up.
const EMPTY_CATALOG: Catalog = { groups: [], offeringsByGroup: {}, sectionsByKey: {}, commonSectionKeys: [] };

async function readCatalogSafe(includeRetired: boolean): Promise<Catalog> {
  try {
    return await readCatalog(includeRetired);
  } catch (err) {
    console.error("[onboarding] loadCatalog failed; serving empty catalog:", (err as Error).message);
    return EMPTY_CATALOG;
  }
}

// Per-request memoized reads — dedupe multiple calls within one request, always
// fresh across requests so admin/builder edits reflect immediately.
// loadCatalog = active rows only (every resolution path). loadFullCatalog =
// retired rows included, used solely to render retired-but-answered fields.
export const loadCatalog = cache(() => readCatalogSafe(false));
export const loadFullCatalog = cache(() => readCatalogSafe(true));

// Placeholder for Plan 2 (builder mutations) to invalidate a cross-request
// cache. No-op today since loadCatalog is per-request.
export function revalidateOnboardingCatalog(): void {}
