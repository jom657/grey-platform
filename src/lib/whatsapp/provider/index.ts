import type { WhatsappProvider } from "./types";
import { baileysProvider } from "./baileys";
import { getAgencyForProject } from "@/lib/agencies/agency";
import { getConnectionSecrets } from "@/lib/agencies/connections";

let cachedWhapi: WhatsappProvider | null = null;
// Keyed by token, so replacing an agency's token can't serve the old one.
const agencyProviders = new Map<string, WhatsappProvider>();

/** The house number: our own WhatsApp account. */
export async function getProvider(): Promise<WhatsappProvider> {
  const which = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();

  if (which === "whapi") {
    if (!cachedWhapi) {
      // Lazy import so the Whapi client + crypto helpers only load when
      // actually selected — avoids importing the encryption module
      // during Baileys-only deploys.
      const mod = await import("./whapi");
      cachedWhapi = await mod.createWhapiProvider();
    }
    return cachedWhapi;
  }

  return baileysProvider;
}

/**
 * A white-label agency's own number. Throws AgencyConnectionError when it's
 * missing or broken: sending from our number instead would expose us.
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

/** The number that serves this project: the agency's, or ours for house clients. */
export async function getProviderForProject(projectId: string): Promise<WhatsappProvider> {
  const agency = await getAgencyForProject(projectId);
  return agency.kind === "WHITE_LABEL" ? getProviderForAgency(agency.id) : getProvider();
}

export function resetProviderCacheForTests() {
  cachedWhapi = null;
  agencyProviders.clear();
}

export type { WhatsappProvider, WhatsappConnectionStatus } from "./types";
