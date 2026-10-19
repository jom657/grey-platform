// Tools → Video editor guards. Automations share the Max subscription and come
// first, so an admin can pause the editor and caps how many runs (edit or final,
// all users) start per Philippine calendar day.
import prisma from "@/lib/prisma";

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC instant of the most recent 00:00 in the Philippines (UTC+8). */
export function phtDayStart(now: Date): Date {
  const local = now.getTime() + PHT_OFFSET_MS;
  return new Date(local - (local % DAY_MS) - PHT_OFFSET_MS);
}

export async function getEditorSettings(): Promise<{ enabled: boolean; cap: number; driveFolderId: string | null }> {
  const s = await prisma.systemSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton" }, update: {} });
  return { enabled: s.videoEditorEnabled, cap: s.videoEditorDailyRunCap, driveFolderId: s.videoEditorDriveFolderId };
}

export async function getUsageToday(now = new Date()): Promise<{ used: number; cap: number; enabled: boolean }> {
  const [{ enabled, cap }, used] = await Promise.all([
    getEditorSettings(),
    prisma.videoRun.count({ where: { createdAt: { gte: phtDayStart(now) } } }),
  ]);
  return { used, cap, enabled };
}

export async function checkRunAllowed(
  now = new Date()
): Promise<{ ok: true; used: number; cap: number } | { ok: false; reason: string; used: number; cap: number }> {
  const { used, cap, enabled } = await getUsageToday(now);
  if (!enabled) return { ok: false, reason: "Video editor is paused by an admin", used, cap };
  if (used >= cap) return { ok: false, reason: `Daily limit reached (${used}/${cap}), resets at midnight PHT`, used, cap };
  return { ok: true, used, cap };
}
