"use server";

// CRUD server actions for the admin onboarding builder (/admin/onboarding).
// All mutations are ADMIN/MANAGER-gated. Deletes RETIRE (set retiredAt) rather
// than hard-delete — safe by default and forward-compatible with Plan 3's
// impact-aware purge. Keys are auto-generated (immutable) via slugKey.
// loadCatalog is per-request cached, so edits reflect on the next request;
// revalidatePath refreshes the builder page.

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { slugKey } from "@/lib/onboarding/keygen";

type Cadence = "MONTHLY" | "ONE_TIME";
type Result = { ok: boolean; error?: string };

const done = (): Result => {
  revalidatePath("/admin/onboarding");
  return { ok: true };
};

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

export async function retireGroup(id: string): Promise<Result> {
  await requireAdminOrManager();
  await prisma.serviceGroup.update({ where: { id }, data: { retiredAt: new Date() } });
  return done();
}

export async function reorderGroups(orderedIds: string[]): Promise<Result> {
  await requireAdminOrManager();
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.serviceGroup.update({ where: { id }, data: { position: i } })),
  );
  return done();
}
