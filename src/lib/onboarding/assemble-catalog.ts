import type { BillingCadence, Catalog, CatalogSection, FieldType } from "@/lib/onboarding/catalog";
import type { BuilderData } from "@/actions/onboarding-builder-data";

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

// Build a live Catalog from the admin builder's in-memory data (for preview,
// client-side). Maps offering→form links (by id) to section keys.
export function builderDataToCatalog(data: BuilderData): Catalog {
  const keyById = new Map(data.forms.map((f) => [f.id, f.key]));
  const raw: RawCatalog = {
    groups: data.groups.map((g) => ({
      key: g.key, label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence as BillingCadence, internalOnly: g.internalOnly, position: g.position,
    })),
    sections: data.forms.map((f) => ({
      key: f.key, title: f.title, description: f.description, alwaysInclude: f.alwaysInclude, position: f.position,
      questions: f.questions.map((q) => ({
        key: q.key, label: q.label, type: q.type, help: q.help, placeholder: q.placeholder, required: q.required,
        options: q.options, link: q.link, frontPageKey: q.frontPageKey, instructions: q.instructions, grantTo: q.grantTo, position: q.position,
      })),
    })),
    offerings: data.groups.flatMap((g) =>
      g.offerings.map((o) => ({
        code: g.key, key: o.key, label: o.label, blurb: o.blurb, priceCents: o.priceCents, priceLabel: o.priceLabel,
        cadence: o.cadence as BillingCadence | null, position: o.position,
        sectionKeys: o.sectionIds.map((id) => keyById.get(id)).filter((k): k is string => !!k),
      })),
    ),
    commonSectionKeys: data.forms.filter((f) => f.alwaysInclude).sort((a, b) => a.position - b.position).map((f) => f.key),
  };
  return assembleCatalog(raw);
}
