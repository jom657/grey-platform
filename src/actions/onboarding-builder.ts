"use server";

// CRUD server actions for the admin onboarding builder (/admin/onboarding).
// All mutations are ADMIN/MANAGER-gated. Deletes RETIRE (set retiredAt) rather
// than hard-delete — safe by default and forward-compatible with Plan 3's
// impact-aware purge. Keys are auto-generated (immutable) via slugKey.
// loadCatalog is per-request cached, so edits reflect on the next request;
// revalidatePath refreshes the builder page.

import { revalidatePath } from "next/cache";
import { ServiceCode, type QuestionType } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { slugKey } from "@/lib/onboarding/keygen";
import { deleteMode, countAnswered, type DeleteMode } from "@/lib/onboarding/builder-delete";

type Cadence = "MONTHLY" | "ONE_TIME";
type Result = { ok: boolean; error?: string };

const done = (): Result => {
  revalidatePath("/admin/onboarding");
  return { ok: true };
};

// ClientService.code / ServicePackageConfig.code are still the ServiceCode enum
// (the enum→string migration is deferred). Custom groups created in the builder
// carry non-enum keys and therefore can never have holds or provisioning config,
// so we skip those queries rather than let Prisma reject an unknown enum value.
const ENUM_CODES = new Set<string>(Object.values(ServiceCode));
const asEnumCode = (key: string): ServiceCode | null => (ENUM_CODES.has(key) ? (key as ServiceCode) : null);

// What a delete will do + the counts behind that decision, for the confirm UI.
// `mode` = "purge" (hard delete — nothing references it) or "retire" (soft —
// keep the definition so answered clients still see their data read-only).
export type DeleteImpact = {
  mode: DeleteMode;
  label: string;
  /** saved answers affected (question / form) */
  answers: number;
  /** client holds affected (offering / group) */
  holds: number;
  /** child offerings under a group */
  offerings: number;
};
const emptyImpact = (label: string): DeleteImpact => ({ mode: "purge", label, answers: 0, holds: 0, offerings: 0 });

// ── Groups ────────────────────────────────────────────────────────────────

export async function createGroup(input: {
  label: string;
  blurb?: string;
  defaultCadence: Cadence;
  internalOnly?: boolean;
}): Promise<Result> {
  await requireAdminOrManager();
  const label = input.label.trim();
  if (!label) return { ok: false, error: "Label is required" };
  const rows = await prisma.serviceGroup.findMany({ select: { key: true, position: true } });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.serviceGroup.create({
    data: {
      key: slugKey(label, taken),
      label,
      blurb: input.blurb ?? "",
      defaultCadence: input.defaultCadence as never,
      internalOnly: input.internalOnly ?? false,
      position: maxPos + 1,
    },
  });
  return done();
}

export async function updateGroup(
  id: string,
  input: { label?: string; blurb?: string; defaultCadence?: Cadence; internalOnly?: boolean },
): Promise<Result> {
  await requireAdminOrManager();
  if (input.label !== undefined && !input.label.trim()) return { ok: false, error: "Label is required" };
  await prisma.serviceGroup.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.blurb !== undefined ? { blurb: input.blurb } : {}),
      ...(input.defaultCadence !== undefined ? { defaultCadence: input.defaultCadence as never } : {}),
      ...(input.internalOnly !== undefined ? { internalOnly: input.internalOnly } : {}),
    },
  });
  return done();
}

export async function getGroupImpact(id: string): Promise<DeleteImpact> {
  await requireAdminOrManager();
  const g = await prisma.serviceGroup.findUnique({
    where: { id },
    include: { offerings: { where: { retiredAt: null }, select: { id: true } } },
  });
  if (!g) return emptyImpact("group");
  const code = asEnumCode(g.key);
  const holds = code ? await prisma.clientService.count({ where: { code } }) : 0;
  return { ...emptyImpact(g.label), mode: deleteMode(holds), holds, offerings: g.offerings.length };
}

export async function deleteGroup(id: string): Promise<Result> {
  await requireAdminOrManager();
  const g = await prisma.serviceGroup.findUnique({ where: { id } });
  if (!g) return done();
  const code = asEnumCode(g.key);
  const holds = code ? await prisma.clientService.count({ where: { code } }) : 0;
  if (deleteMode(holds) === "purge") {
    await prisma.$transaction([
      ...(code ? [prisma.servicePackageConfig.deleteMany({ where: { code } })] : []),
      prisma.serviceGroup.delete({ where: { id } }), // cascades offerings + their section links
    ]);
  } else {
    await prisma.serviceGroup.update({ where: { id }, data: { retiredAt: new Date() } });
  }
  return done();
}

export async function reorderGroups(orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.serviceGroup.update({ where: { id }, data: { position: i } })),
  );
  return done();
}

// ── Offerings ───────────────────────────────────────────────────────────────

export async function createOffering(input: {
  groupId: string;
  label: string;
  blurb?: string | null;
  priceCents?: number | null;
  priceLabel?: string | null;
  cadence?: Cadence | null;
}): Promise<Result> {
  await requireAdminOrManager();
  const label = input.label.trim();
  if (!label) return { ok: false, error: "Label is required" };
  const rows = await prisma.offering.findMany({
    where: { groupId: input.groupId },
    select: { key: true, position: true },
  });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.offering.create({
    data: {
      groupId: input.groupId,
      key: slugKey(label, taken),
      label,
      blurb: input.blurb ?? null,
      priceCents: input.priceCents ?? null,
      priceLabel: input.priceLabel ?? null,
      cadence: (input.cadence ?? null) as never,
      position: maxPos + 1,
    },
  });
  return done();
}

export async function updateOffering(
  id: string,
  input: {
    label?: string;
    blurb?: string | null;
    priceCents?: number | null;
    priceLabel?: string | null;
    cadence?: Cadence | null;
  },
): Promise<Result> {
  await requireAdminOrManager();
  if (input.label !== undefined && !input.label.trim()) return { ok: false, error: "Label is required" };
  await prisma.offering.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.blurb !== undefined ? { blurb: input.blurb } : {}),
      ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
      ...(input.priceLabel !== undefined ? { priceLabel: input.priceLabel } : {}),
      ...(input.cadence !== undefined ? { cadence: input.cadence as never } : {}),
    },
  });
  return done();
}

export async function getOfferingImpact(id: string): Promise<DeleteImpact> {
  await requireAdminOrManager();
  const o = await prisma.offering.findUnique({ where: { id }, include: { group: { select: { key: true } } } });
  if (!o) return emptyImpact("service");
  const code = asEnumCode(o.group.key);
  const holds = code ? await prisma.clientService.count({ where: { code, packageKey: o.key } }) : 0;
  return { ...emptyImpact(o.label), mode: deleteMode(holds), holds };
}

export async function deleteOffering(id: string): Promise<Result> {
  await requireAdminOrManager();
  const o = await prisma.offering.findUnique({ where: { id }, include: { group: { select: { key: true } } } });
  if (!o) return done();
  const code = asEnumCode(o.group.key);
  const holds = code ? await prisma.clientService.count({ where: { code, packageKey: o.key } }) : 0;
  if (deleteMode(holds) === "purge") {
    await prisma.$transaction([
      ...(code ? [prisma.servicePackageConfig.deleteMany({ where: { code, packageKey: o.key } })] : []),
      prisma.offering.delete({ where: { id } }), // cascades its section links
    ]);
  } else {
    await prisma.offering.update({ where: { id }, data: { retiredAt: new Date() } });
  }
  return done();
}

export async function reorderOfferings(groupId: string, orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  void groupId; // reorder is by explicit id list; groupId documents the scope
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.offering.update({ where: { id }, data: { position: i } })),
  );
  return done();
}

// Replace an offering's attached forms with the given ordered set.
export async function setOfferingForms(offeringId: string, sectionIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction([
    prisma.offeringSection.deleteMany({ where: { offeringId } }),
    prisma.offeringSection.createMany({
      data: sectionIds.map((sectionId, i) => ({ offeringId, sectionId, position: i })),
    }),
  ]);
  return done();
}

// The inverse of setOfferingForms — pin a single form onto exactly the given
// set of offerings. Drives the "Attach to services" flow from the Forms tab so
// the form↔service link is editable from both sides. Appends the form to the
// end of each newly-linked offering's form list; removes it from de-selected
// ones. Untouched links keep their position.
export async function setFormOfferings(formId: string, offeringIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  const existing = await prisma.offeringSection.findMany({
    where: { sectionId: formId },
    select: { offeringId: true },
  });
  const have = new Set(existing.map((e) => e.offeringId));
  const want = new Set(offeringIds);
  const toRemove = [...have].filter((id) => !want.has(id));
  const toAdd = [...want].filter((id) => !have.has(id));

  if (!toRemove.length && !toAdd.length) return done();

  await prisma.$transaction([
    ...(toRemove.length
      ? [prisma.offeringSection.deleteMany({ where: { sectionId: formId, offeringId: { in: toRemove } } })]
      : []),
    // Append after each offering's current forms so ordering stays sensible.
    ...toAdd.map((offeringId) =>
      prisma.offeringSection.create({ data: { offeringId, sectionId: formId, position: 1000 } }),
    ),
  ]);
  return done();
}

// ── Forms (sections) ──────────────────────────────────────────────────────

export async function createForm(input: {
  title: string;
  description?: string | null;
  alwaysInclude?: boolean;
}): Promise<Result> {
  await requireAdminOrManager();
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Title is required" };
  const rows = await prisma.formSection.findMany({ select: { key: true, position: true } });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.formSection.create({
    data: {
      key: slugKey(title, taken),
      title,
      description: input.description ?? null,
      alwaysInclude: input.alwaysInclude ?? false,
      position: maxPos + 1,
    },
  });
  return done();
}

export async function updateForm(
  id: string,
  input: { title?: string; description?: string | null; alwaysInclude?: boolean },
): Promise<Result> {
  await requireAdminOrManager();
  if (input.title !== undefined && !input.title.trim()) return { ok: false, error: "Title is required" };
  await prisma.formSection.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.alwaysInclude !== undefined ? { alwaysInclude: input.alwaysInclude } : {}),
    },
  });
  return done();
}

export async function getFormImpact(id: string): Promise<DeleteImpact> {
  await requireAdminOrManager();
  const f = await prisma.formSection.findUnique({ where: { id } });
  if (!f) return emptyImpact("form");
  const rows = await prisma.onboardingStepState.findMany({
    where: { stepKey: f.key, answers: { not: null } },
    select: { answers: true },
  });
  const answers = countAnswered(rows);
  return { ...emptyImpact(f.title), mode: deleteMode(answers), answers };
}

export async function deleteForm(id: string): Promise<Result> {
  await requireAdminOrManager();
  const f = await prisma.formSection.findUnique({ where: { id } });
  if (!f) return done();
  const rows = await prisma.onboardingStepState.findMany({
    where: { stepKey: f.key, answers: { not: null } },
    select: { answers: true },
  });
  if (deleteMode(countAnswered(rows)) === "purge") {
    await prisma.formSection.delete({ where: { id } }); // cascades questions + section links
  } else {
    await prisma.formSection.update({ where: { id }, data: { retiredAt: new Date() } });
  }
  return done();
}

export async function reorderForms(orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.formSection.update({ where: { id }, data: { position: i } })),
  );
  return done();
}

// ── Questions ─────────────────────────────────────────────────────────────

export type QuestionInput = {
  label: string;
  type: QuestionType;
  help?: string | null;
  placeholder?: string | null;
  required?: boolean;
  options?: string[];
  link?: string | null;
  frontPageKey?: string | null;
  instructions?: string[];
  grantTo?: string | null;
};

export async function createQuestion(sectionId: string, input: QuestionInput): Promise<Result> {
  await requireAdminOrManager();
  const label = input.label.trim();
  if (!label) return { ok: false, error: "Label is required" };
  const rows = await prisma.question.findMany({ where: { sectionId }, select: { key: true, position: true } });
  const taken = new Set(rows.map((r) => r.key));
  const maxPos = rows.reduce((m, r) => Math.max(m, r.position), -1);
  await prisma.question.create({
    data: {
      sectionId,
      key: slugKey(label, taken),
      label,
      type: input.type,
      help: input.help ?? null,
      placeholder: input.placeholder ?? null,
      required: input.required ?? false,
      options: input.options ?? [],
      link: input.link ?? null,
      frontPageKey: input.frontPageKey ?? null,
      instructions: input.instructions ?? [],
      grantTo: input.grantTo ?? null,
      position: maxPos + 1,
    },
  });
  return done();
}

export async function updateQuestion(id: string, input: Partial<QuestionInput>): Promise<Result> {
  await requireAdminOrManager();
  if (input.label !== undefined && !input.label.trim()) return { ok: false, error: "Label is required" };
  await prisma.question.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.help !== undefined ? { help: input.help } : {}),
      ...(input.placeholder !== undefined ? { placeholder: input.placeholder } : {}),
      ...(input.required !== undefined ? { required: input.required } : {}),
      ...(input.options !== undefined ? { options: input.options } : {}),
      ...(input.link !== undefined ? { link: input.link } : {}),
      ...(input.frontPageKey !== undefined ? { frontPageKey: input.frontPageKey } : {}),
      ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
      ...(input.grantTo !== undefined ? { grantTo: input.grantTo } : {}),
    },
  });
  return done();
}

export async function getQuestionImpact(id: string): Promise<DeleteImpact> {
  await requireAdminOrManager();
  const q = await prisma.question.findUnique({ where: { id }, include: { section: { select: { key: true } } } });
  if (!q) return emptyImpact("question");
  const rows = await prisma.onboardingStepState.findMany({
    where: { stepKey: q.section.key, answers: { not: null } },
    select: { answers: true },
  });
  const answers = countAnswered(rows, q.key);
  return { ...emptyImpact(q.label), mode: deleteMode(answers), answers };
}

export async function deleteQuestion(id: string): Promise<Result> {
  await requireAdminOrManager();
  const q = await prisma.question.findUnique({ where: { id }, include: { section: { select: { key: true } } } });
  if (!q) return done();
  const rows = await prisma.onboardingStepState.findMany({
    where: { stepKey: q.section.key, answers: { not: null } },
    select: { answers: true },
  });
  if (deleteMode(countAnswered(rows, q.key)) === "purge") {
    await prisma.question.delete({ where: { id } });
  } else {
    await prisma.question.update({ where: { id }, data: { retiredAt: new Date() } });
  }
  return done();
}

export async function reorderQuestions(sectionId: string, orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  void sectionId; // reorder is by explicit id list; sectionId documents the scope
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.question.update({ where: { id }, data: { position: i } })),
  );
  return done();
}
