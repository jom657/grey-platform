// SEO Autopilot guard: sidecar runs (scans that started the agent + regenerates)
// per Philippine calendar day. Automations share the Max subscription, so one
// admin-set number keeps Autopilot from crowding out the others.
import prisma from "@/lib/prisma";
import { phtDayStart } from "@/lib/video-editor/limits";

export async function checkAutopilotRunAllowed(
  now = new Date()
): Promise<{ ok: true; used: number; cap: number } | { ok: false; reason: string; used: number; cap: number }> {
  const [settings, used] = await Promise.all([
    prisma.systemSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton" }, update: {} }),
    prisma.seoScan.count({
      where: { startedAt: { gte: phtDayStart(now) }, OR: [{ ranAgent: true }, { kind: "REGENERATE" }] },
    }),
  ]);
  const cap = settings.seoAutopilotDailyRunCap;
  if (used >= cap) return { ok: false, reason: `Daily SEO Autopilot limit reached (${used}/${cap}), resets at midnight PHT`, used, cap };
  return { ok: true, used, cap };
}
