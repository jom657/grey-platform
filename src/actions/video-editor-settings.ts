"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { getUsageToday } from "@/lib/video-editor/limits";

// Tools → Video editor → Settings: the admin on/off switch and the daily run cap.
// Every team role can read them; only ADMIN can change them. (The results folder is
// fixed in code: src/lib/video-editor/sources.ts.)

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function getVideoEditorSettings(): Promise<Result<{ enabled: boolean; cap: number; used: number; canEdit: boolean }>> {
  const s = await rejectIfClient();
  if (!s.ok) return { ok: false, error: s.error };
  const usage = await getUsageToday();
  return { ok: true, ...usage, canEdit: s.role === "ADMIN" };
}

export async function updateVideoEditorSettings(input: { enabled?: boolean; dailyRunCap?: number }): Promise<Result> {
  const s = await rejectIfClient();
  if (!s.ok) return { ok: false, error: s.error };
  if (s.role !== "ADMIN") return { ok: false, error: "Forbidden" };
  const data: { videoEditorEnabled?: boolean; videoEditorDailyRunCap?: number } = {};
  if (input.enabled !== undefined) data.videoEditorEnabled = !!input.enabled;
  if (input.dailyRunCap !== undefined) {
    const cap = input.dailyRunCap;
    if (!Number.isInteger(cap) || cap < 0 || cap > 500)
      return { ok: false, error: "The daily cap must be a whole number from 0 to 500" };
    data.videoEditorDailyRunCap = cap;
  }
  await prisma.systemSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton", ...data }, update: data });
  revalidatePath("/tools/video");
  return { ok: true };
}
