"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { extractFolderIdFromUrl, validateFolderId } from "@/lib/google-drive";
import { getEditorSettings, getUsageToday } from "@/lib/video-editor/limits";

// Tools → Video editor → Settings: the admin on/off switch, the daily run cap and the
// Drive results folder. Every team role can read them; only ADMIN can change them.

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function getVideoEditorSettings(): Promise<
  Result<{ enabled: boolean; cap: number; used: number; driveFolderId: string | null; canEdit: boolean }>
> {
  const s = await rejectIfClient();
  if (!s.ok) return { ok: false, error: s.error };
  const [usage, { driveFolderId }] = await Promise.all([getUsageToday(), getEditorSettings()]);
  return { ok: true, ...usage, driveFolderId, canEdit: s.role === "ADMIN" };
}

export async function updateVideoEditorSettings(input: { enabled?: boolean; dailyRunCap?: number; driveFolder?: string }): Promise<Result> {
  const s = await rejectIfClient();
  if (!s.ok) return { ok: false, error: s.error };
  if (s.role !== "ADMIN") return { ok: false, error: "Forbidden" };
  const data: { videoEditorEnabled?: boolean; videoEditorDailyRunCap?: number; videoEditorDriveFolderId?: string | null } = {};
  if (input.driveFolder !== undefined) {
    const link = input.driveFolder.trim();
    if (!link) data.videoEditorDriveFolderId = null;
    else {
      const id = extractFolderIdFromUrl(link);
      if (!id) return { ok: false, error: "Paste a Google Drive folder link" };
      const check = await validateFolderId(id);
      if (!check.valid) return { ok: false, error: check.error ?? "That folder can't be opened" };
      data.videoEditorDriveFolderId = id;
    }
  }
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
