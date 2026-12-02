// Which WhatsApp number serves a project: always its agency's own Whapi number
// (AgencyConnection WHATSAPP), Magnet included (Task B0). There is no house
// number from server settings. Whether the team may send there is the number's
// mode (src/lib/whatsapp/group-policy.ts), not which agency it belongs to.
import type { WhatsappProvider } from "./types";
import { getConnectionSecrets } from "@/lib/agencies/connections";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import prisma from "@/lib/prisma";

// Keyed by token, so replacing an agency's token can't serve the old one.
const agencyProviders = new Map<string, WhatsappProvider>();

/**
 * An agency's own number. Throws AgencyConnectionError when it's missing or
 * broken: sending from another number instead would expose the wrong sender.
 */
export async function getProviderForAgency(agencyId: string): Promise<WhatsappProvider> {
  const { token } = await getConnectionSecrets(agencyId, "WHATSAPP");
  let provider = agencyProviders.get(token);
  if (!provider) {
    const mod = await import("./whapi");
    provider = await mod.createWhapiProvider(token);
    agencyProviders.set(token, provider);
  }
  return provider;
}

/** Team work with no project (group pickers, reconcile): the house agency's number. */
export async function getProvider(): Promise<WhatsappProvider> {
  return getProviderForAgency(HOUSE_AGENCY_ID);
}

/** The number that serves this project: its own agency's. */
export async function getProviderForProject(projectId: string): Promise<WhatsappProvider> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { agencyId: true } });
  if (!project) throw new Error("Project not found");
  return getProviderForAgency(project.agencyId);
}

export function resetProviderCacheForTests() {
  agencyProviders.clear();
}

export type { WhatsappProvider, WhatsappConnectionStatus } from "./types";
