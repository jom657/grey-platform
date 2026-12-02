import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { checkClientLogin } from "@/lib/platform/client-login";
import { externalIdsByClient } from "@/lib/platform/data-source-ids";

/**
 * Every client's LSA accounts, for every agency (Magnet is a regular agency):
 * each client's LSA ids in ClientDataSourceId (service GOOGLE_ADS). There is no
 * other source (the magnet DB isn't read). `ready` means our ticks may run for it
 * (parity spec §6.2): an active client whose agency has `tool:lsa` and for which
 * the per-client resolver finds a login (the client's own, its agency's own Ads
 * manager, or the grey Ads manager). A missing or BROKEN login is simply not
 * ready: the ticks skip it, never crash.
 */
/** Ids are stored with and without dashes, so compare digits. */
export function lsaDigits(id: string): string {
  return id.replace(/\D/g, "");
}

export type LsaClientRow = {
  agencyId: string;
  clientAccountId: string;
  businessName: string;
  projectId: string | null;
  projectName: string | null;
  lsaCustomerId: string;
  active: boolean;
  hasFeature: boolean;
  ready: boolean;
};

export async function lsaClientRows(): Promise<LsaClientRow[]> {
  const byClient = await externalIdsByClient("GOOGLE_ADS");
  if (byClient.length === 0) return [];
  const clients = await prisma.clientAccount.findMany({
    where: { id: { in: byClient.map((c) => c.clientAccountId) } },
    select: {
      id: true,
      businessName: true,
      status: true,
      agency: { select: { kind: true, features: true } },
      project: { select: { id: true, name: true } },
    },
  });
  const info = new Map(clients.map((c) => [c.id, c]));
  const out: LsaClientRow[] = [];
  for (const { clientAccountId, agencyId, ids } of byClient) {
    const c = info.get(clientAccountId);
    if (!c) continue;
    const active = c.status === "ACTIVE";
    const hasFeature = agencyHasFeature(c.agency, "tool:lsa");
    const ready = active && hasFeature && (await adsLoginReady(clientAccountId));
    for (const lsaCustomerId of ids) {
      out.push({
        agencyId,
        clientAccountId,
        businessName: c.businessName,
        projectId: c.project?.id ?? null,
        projectName: c.project?.name ?? null,
        lsaCustomerId,
        active,
        hasFeature,
        ready,
      });
    }
  }
  return out;
}

/** The resolver finds an Ads login for this client. Any failure reads as not ready. */
async function adsLoginReady(clientAccountId: string): Promise<boolean> {
  try {
    return (await checkClientLogin(clientAccountId, "GOOGLE_ADS")).ok;
  } catch (err) {
    console.error(`[lsa] login check failed for ${clientAccountId}:`, err instanceof Error ? err.message : "error");
    return false;
  }
}

/** LSA ids our ticks run for (ready rows), every agency's. */
export async function readyLsaCustomerIds(): Promise<Set<string>> {
  return new Set((await lsaClientRows()).filter((r) => r.ready).map((r) => r.lsaCustomerId));
}

/** The row for one LSA id (compared as digits), or undefined. */
export async function lsaClientRowFor(lsaCustomerId: string): Promise<LsaClientRow | undefined> {
  const id = lsaDigits(lsaCustomerId);
  return (await lsaClientRows()).find((r) => lsaDigits(r.lsaCustomerId) === id);
}
