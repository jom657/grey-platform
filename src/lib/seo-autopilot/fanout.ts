// Weekly SEO Autopilot run. Branched from the shared runAutomation by key so
// Autopilot keeps its own enrollment (SeoFixConfig, on by default) and does
// NOT require AI Context, unlike the opt-in AutomationClient fan-out.
import { featureClientWhere } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { SEO_AUTOPILOT_KEY } from "./constants";
import prisma from "@/lib/prisma";
import type { DueAutomation } from "@/lib/automations/scheduler";
import { runSeoScan, sweepStaleScans } from "./scan";
import { SCAN_STALE_MS } from "./constants";

/**
 * Active clients (ACTIVE) with a linked Search Console and Autopilot on (or all of them, for the
 * settings list). One query: no per-client reads.
 */
export async function autopilotClients(
  opts: { includeDisabled?: boolean } = {}
): Promise<{ id: string; businessName: string; enabled: boolean }[]> {
  const clients = await prisma.clientAccount.findMany({
    where: {
      status: "ACTIVE",
      dataSources: { some: { ids: { some: { service: "GOOGLE_GSC", active: true, releasedAt: null } } } },
      // The settings list belongs to the tool; scheduled scans to the automation.
      ...featureClientWhere(opts.includeDisabled ? "tool:seo-fixes" : automationFeature(SEO_AUTOPILOT_KEY)),
    },
    select: { id: true, businessName: true, seoFixConfig: { select: { enabled: true } } },
    orderBy: { businessName: "asc" },
  });
  return clients
    .filter((c) => opts.includeDisabled || c.seoFixConfig?.enabled !== false)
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
