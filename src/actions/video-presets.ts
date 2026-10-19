"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { ensureSeedPresets, validatePreset } from "@/lib/video-editor/presets";

// Tools → Video editor → Presets. Every team role can read (and pick) presets;
// ADMIN/MANAGER curate them. Deleting a preset keeps its projects (presetId → null).

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const PATH = "/tools/video";

async function requireCurator(): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  if (s.role !== "ADMIN" && s.role !== "MANAGER") return { ok: false, error: "Only admins and managers can change presets" };
  return { ok: true };
}

export async function listVideoPresets(opts: { includeDisabled?: boolean } = {}) {
  const s = await rejectIfClient();
  if (!s.ok) return { ok: false as const, error: s.error };
  await ensureSeedPresets();
  const presets = await prisma.videoPreset.findMany({
    where: opts.includeDisabled ? {} : { enabled: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  return { ok: true as const, presets, canEdit: s.role === "ADMIN" || s.role === "MANAGER" };
}

export async function createVideoPreset(input: unknown): Promise<Result<{ id: string }>> {
  const a = await requireCurator();
  if (!a.ok) return a;
  const v = validatePreset(input);
  if (!v.ok) return { ok: false, error: v.problems.join("; ") };
  const last = await prisma.videoPreset.findFirst({ orderBy: { position: "desc" }, select: { position: true } });
  const p = await prisma.videoPreset.create({ data: { ...v.value, position: (last?.position ?? -1) + 1 } });
  revalidatePath(PATH);
  return { ok: true, id: p.id };
}

export async function updateVideoPreset(id: string, input: unknown): Promise<Result> {
  const a = await requireCurator();
  if (!a.ok) return a;
  const v = validatePreset(input);
  if (!v.ok) return { ok: false, error: v.problems.join("; ") };
  await prisma.videoPreset.update({ where: { id }, data: v.value });
  revalidatePath(PATH);
  return { ok: true };
}

export async function deleteVideoPreset(id: string): Promise<Result> {
  const a = await requireCurator();
  if (!a.ok) return a;
  await prisma.videoPreset.delete({ where: { id } });
  revalidatePath(PATH);
  return { ok: true };
}

export async function reorderVideoPresets(ids: string[]): Promise<Result> {
  const a = await requireCurator();
  if (!a.ok) return a;
  await prisma.$transaction(ids.map((id, position) => prisma.videoPreset.update({ where: { id }, data: { position } })));
  revalidatePath(PATH);
  return { ok: true };
}
