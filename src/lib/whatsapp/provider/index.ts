import type { WhatsappProvider } from "./types";
import { baileysProvider } from "./baileys";

let cachedWhapi: WhatsappProvider | null = null;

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

export function resetProviderCacheForTests() {
  cachedWhapi = null;
}

export type { WhatsappProvider, WhatsappConnectionStatus } from "./types";
