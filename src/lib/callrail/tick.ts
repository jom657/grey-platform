import prisma from "@/lib/prisma";
import { getConnectionSecrets, markConnectionBroken } from "@/lib/agencies/connections";
import { notifyDiscord } from "@/lib/notifications/discord";
import { CallrailApiError, listRecentCalls } from "./client";
import { handleCall, STALE_SENDING_MS } from "./leads";

/**
 * CallRail doesn't retry failed webhooks, so this catches anything missed and
 * sends calls that were waiting for a recording. Anything already handled is a
 * no-op, so overlapping with a webhook is safe.
 */
export const POLL_WINDOW_MS = 2 * 60 * 60_000;

async function failStaleSends(now: Date): Promise<void> {
  const stale = await prisma.callrailLead.findMany({
    where: { status: "SENDING", updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } },
    select: { id: true, clientAccount: { select: { businessName: true } } },
  });
  for (const lead of stale) {
    await prisma.callrailLead.updateMany({
      where: { id: lead.id, status: "SENDING" },
      data: { status: "FAILED", error: "Stopped while sending. It may or may not have gone out." },
    });
    await notifyDiscord("agency-leads", {
      content: `Call lead for ${lead.clientAccount.businessName}: stopped while sending. Check the group, it may or may not have gone out.`,
    });
  }
}

export async function tickCallrailLeads(now: Date = new Date()): Promise<{ checked: number }> {
  await failStaleSends(now);

  const clients = await prisma.clientAccount.findMany({
    where: {
      callrailLeadsEnabledAt: { not: null },
      callrailCompanyId: { not: null },
      callrailAccountId: { not: null },
      status: "ACTIVE",
      agency: { kind: "WHITE_LABEL" },
    },
    select: {
      id: true,
      agencyId: true,
      callrailAccountId: true,
      callrailCompanyId: true,
      callrailLeadsEnabledAt: true,
    },
  });

  const byAgency = new Map<string, typeof clients>();
  for (const c of clients) byAgency.set(c.agencyId, [...(byAgency.get(c.agencyId) ?? []), c]);

  const windowStart = now.getTime() - POLL_WINDOW_MS;
  let checked = 0;

  for (const [agencyId, agencyClients] of byAgency) {
    let apiKey: string;
    try {
      ({ apiKey } = await getConnectionSecrets(agencyId, "CALLRAIL"));
    } catch {
      console.warn(`[callrail] agency ${agencyId} has no working connection`);
      continue;
    }

    for (const c of agencyClients) {
      const since = new Date(Math.max(windowStart, c.callrailLeadsEnabledAt!.getTime()));
      try {
        const calls = await listRecentCalls(apiKey, c.callrailAccountId!, c.callrailCompanyId!, since);
        for (const call of calls) await handleCall(agencyId, call, now);
        checked++;
      } catch (err) {
        if (err instanceof CallrailApiError && err.status === 401) {
          await markConnectionBroken(agencyId, "CALLRAIL", "CallRail rejected the API key");
          await notifyDiscord("agency-leads", {
            content: `CallRail rejected an agency's API key, so call leads have stopped. Reconnect it under Settings → Agencies.`,
          });
          break;
        }
        console.error(`[callrail] client ${c.id} failed:`, err instanceof CallrailApiError ? err.message : "error");
      }
    }
  }
  return { checked };
}
