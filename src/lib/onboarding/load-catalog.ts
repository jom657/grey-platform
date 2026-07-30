import "server-only";
import { cache } from "react";
import prisma from "@/lib/prisma";
import type { BillingCadence, Catalog } from "@/lib/onboarding/catalog";
import { assembleCatalog, type RawCatalog } from "@/lib/onboarding/assemble-catalog";

async function readCatalog(): Promise<Catalog> {
  const [groups, sections, offerings] = await Promise.all([
    prisma.serviceGroup.findMany({ where: { retiredAt: null } }),
    prisma.formSection.findMany({
      where: { retiredAt: null },
      include: { questions: { where: { retiredAt: null } } },
    }),
    prisma.offering.findMany({
      where: { retiredAt: null },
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
        .filter((os) => os.section.retiredAt == null)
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

async function readCatalogSafe(): Promise<Catalog> {
  try {
    return await readCatalog();
  } catch (err) {
    console.error("[onboarding] loadCatalog failed; serving empty catalog:", (err as Error).message);
    return EMPTY_CATALOG;
  }
}

// Per-request memoized read — dedupes multiple loadCatalog() calls within one
// request, always fresh across requests so admin/builder edits reflect
// immediately. Plan 2 can layer cross-request caching + tag invalidation on top.
export const loadCatalog = cache(readCatalogSafe);

// Placeholder for Plan 2 (builder mutations) to invalidate a cross-request
// cache. No-op today since loadCatalog is per-request.
export function revalidateOnboardingCatalog(): void {}
