// Weekly SEO Autopilot run. Branched from the shared runAutomation by key so
// Autopilot keeps its own enrollment (SeoFixConfig, on by default) and does
// NOT require AI Context, unlike the opt-in AutomationClient fan-out.
import { featureClientWhere } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { SEO_AUTOPILOT_KEY } from "./constants";
import prisma from "@/lib/prisma";
import { isMagnetConfigured, magnetQuery } from "@/lib/magnet/db";
import type { DueAutomation } from "@/lib/automations/scheduler";
import { runSeoScan, sweepStaleScans } from "./scan";
import { SCAN_STALE_MS } from "./constants";

/** Active clients (hub ACTIVE + magnet client_status active) with Autopilot on (or all, for the settings list). */
export async function autopilotClients(
  opts: { includeDisabled?: boolean } = {}
): Promise<{ id: string; businessName: string; enabled: boolean }[]> {
  const [clients, activeMagnet] = await Promise.all([
    prisma.clientAccount.findMany({
      where: {
        status: "ACTIVE",
        magnetClientId: { not: null },
        // The settings list belongs to the tool; scheduled scans to the automation.
        ...featureClientWhere(opts.includeDisabled ? "tool:seo-fixes" : automationFeature(SEO_AUTOPILOT_KEY)),
      },
      select: { id: true, businessName: true, magnetClientId: true, seoFixConfig: { select: { enabled: true } } },
      orderBy: { businessName: "asc" },
    }),
    isMagnetConfigured()
      ? magnetQuery<{ id: number }>("SELECT id FROM clients WHERE client_status IS DISTINCT FROM false").then(
          (r) => new Set(r.map((x) => x.id))
        )
      : null,
  ]);
  return clients
    .filter((c) => opts.includeDisabled || c.seoFixConfig?.enabled !== false)
    .filter((c) => activeMagnet == null || (c.magnetClientId != null && activeMagnet.has(c.magnetClientId)))
    .map((c) => ({ id: c.id, businessName: c.businessName, enabled: c.seoFixConfig?.enabled !== false }));
}

export async function runSeoAutopilotFanout(automation: DueAutomation, now: Date): Promise<{ ran: number; failed: number }> {
  await sweepStaleScans(now);
  const running = new Set(
    (
      await prisma.seoScan.findMany({
        where: { kind: "SCAN", status: "RUNNING", startedAt: { gte: new Date(now.getTime() - SCAN_STALE_MS) } },
        select: { clientAccountId: true },
      })
    ).map((s) => s.clientAccountId)
  );
  let ran = 0;
  let failed = 0;
  // One client at a time: each scan reads client sites and runs one sidecar draft.
  // A client already being scanned (Scan now) is left alone this week.
  for (const c of (await autopilotClients()).filter((x) => !running.has(x.id))) {
    const r = await runSeoScan({
      clientAccountId: c.id,
      trigger: "WEEKLY",
      automationId: automation.id,
      skillId: automation.skillId,
      skillName: automation.skill.name,
    });
    if (r.ok) ran += 1;
    else failed += 1;
  }
  await prisma.automation.update({
    where: { id: automation.id },
    data: { lastRunOk: failed === 0, lastRunError: failed === 0 ? null : `${failed} client scan(s) failed` },
  });
  return { ran, failed };
}
