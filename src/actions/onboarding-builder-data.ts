"use server";

// Read model for the admin onboarding builder. Returns the full (non-retired)
// tree — groups → offerings (+ attached form ids) and the form library →
// questions — as plain serializable data the client builder renders.

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";

export interface BuilderOffering {
  id: string;
  key: string;
  label: string;
  blurb: string | null;
  priceCents: number | null;
  priceLabel: string | null;
  cadence: string | null;
  position: number;
  sectionIds: string[];
}
export interface BuilderGroup {
  id: string;
  key: string;
  label: string;
  blurb: string;
  defaultCadence: string;
  internalOnly: boolean;
  position: number;
  offerings: BuilderOffering[];
}
export interface BuilderQuestion {
  id: string;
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
}
export interface BuilderForm {
  id: string;
  key: string;
  title: string;
  description: string | null;
  alwaysInclude: boolean;
  position: number;
  questions: BuilderQuestion[];
}
export interface BuilderData {
  groups: BuilderGroup[];
  forms: BuilderForm[];
}

export async function loadBuilderData(): Promise<BuilderData> {
  await requireAdminOrManager();
  const [groups, forms] = await Promise.all([
    prisma.serviceGroup.findMany({
      where: { retiredAt: null },
      orderBy: { position: "asc" },
      include: {
        offerings: {
          where: { retiredAt: null },
          orderBy: { position: "asc" },
          include: { sections: { orderBy: { position: "asc" }, include: { section: true } } },
        },
      },
    }),
    prisma.formSection.findMany({
      where: { retiredAt: null },
      orderBy: { position: "asc" },
      include: { questions: { where: { retiredAt: null }, orderBy: { position: "asc" } } },
    }),
  ]);

  return {
    groups: groups.map((g) => ({
      id: g.id,
      key: g.key,
      label: g.label,
      blurb: g.blurb,
      defaultCadence: g.defaultCadence,
      internalOnly: g.internalOnly,
      position: g.position,
      offerings: g.offerings.map((o) => ({
        id: o.id,
        key: o.key,
        label: o.label,
        blurb: o.blurb,
        priceCents: o.priceCents,
        priceLabel: o.priceLabel,
        cadence: o.cadence,
        position: o.position,
        sectionIds: o.sections.filter((os) => os.section.retiredAt == null).map((os) => os.section.id),
      })),
    })),
    forms: forms.map((f) => ({
      id: f.id,
      key: f.key,
      title: f.title,
      description: f.description,
      alwaysInclude: f.alwaysInclude,
      position: f.position,
      questions: f.questions.map((q) => ({
        id: q.id,
        key: q.key,
        label: q.label,
        type: q.type,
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
  };
}
