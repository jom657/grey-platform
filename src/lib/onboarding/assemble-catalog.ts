import type { BillingCadence, Catalog, CatalogSection, FieldType } from "@/lib/onboarding/catalog";

// Pure catalog assembly — no DB, no server-only, no next/cache imports, so it
// is unit-testable and reusable. load-catalog.ts wraps this with the DB read +
// cache; the builder (Plan 2) can reuse it for previews.

const ENUM_TO_FIELD_TYPE: Record<string, FieldType> = {
  text: "text",
  textarea: "textarea",
  url: "url",
  select: "select",
  multiselect: "multiselect",
  boolean: "boolean",
  date: "date",
  file: "file",
  grantAccess: "grant-access",
};

// A plain projection of the DB rows — the input the pure assembler consumes.
export interface RawCatalog {
  groups: {
    key: string;
    label: string;
    blurb: string;
    defaultCadence: BillingCadence;
    internalOnly: boolean;
    position: number;
  }[];
  sections: {
    key: string;
    title: string;
    description: string | null;
    alwaysInclude: boolean;
    position: number;
    questions: {
      key: string;
      label: string;
      type: string;
      help: string | null;
      placeholder: string | null;
      required: boolean;
      options: string[];
      link: string | null;
      frontPageKey: string | null;
      instructions: string[];
      grantTo: string | null;
      position: number;
    }[];
  }[];
  offerings: {
    code: string;
    key: string;
    label: string;
    blurb: string | null;
    priceCents: number | null;
    priceLabel: string | null;
    cadence: BillingCadence | null;
    position: number;
    sectionKeys: string[];
  }[];
  commonSectionKeys: string[];
}

// Pure — turns the DB projection into the resolver-facing Catalog shape.
export function assembleCatalog(raw: RawCatalog): Catalog {
  const sectionsByKey: Record<string, CatalogSection> = {};
  for (const s of raw.sections) {
    sectionsByKey[s.key] = {
      key: s.key,
      title: s.title,
      description: s.description ?? undefined,
      alwaysInclude: s.alwaysInclude,
      position: s.position,
      fields: [...s.questions]
        .sort((a, b) => a.position - b.position)
        .map((q) => ({
          key: q.key,
          label: q.label,
          type: ENUM_TO_FIELD_TYPE[q.type] ?? "text",
          placeholder: q.placeholder ?? undefined,
          help: q.help ?? undefined,
          required: q.required,
          options: q.options.length ? q.options : undefined,
          instructions: q.instructions.length ? q.instructions : undefined,
          grantTo: q.grantTo ?? undefined,
          link: q.link ?? undefined,
        })),
    };
  }

  const offeringsByGroup: Record<string, Catalog["offeringsByGroup"][string]> = {};
  for (const o of [...raw.offerings].sort((a, b) => a.position - b.position)) {
    (offeringsByGroup[o.code] ??= []).push({
      code: o.code,
      key: o.key,
      label: o.label,
      blurb: o.blurb ?? undefined,
      priceCents: o.priceCents,
      priceLabel: o.priceLabel ?? undefined,
      cadence: o.cadence ?? undefined,
      position: o.position,
      sectionKeys: o.sectionKeys,
    });
  }

  return {
    groups: [...raw.groups].sort((a, b) => a.position - b.position),
    offeringsByGroup,
    sectionsByKey,
    commonSectionKeys: raw.commonSectionKeys,
  };
}
