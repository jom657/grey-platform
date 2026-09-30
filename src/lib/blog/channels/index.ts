import type { SocialChannel } from "@prisma/client";
import type { ChannelConnector } from "./types";
import { gbpConnector } from "./gbp";

export type { ChannelConnector, ChannelPublishInput } from "./types";

// Keep in sync with CONNECTED_CHANNELS in src/lib/blog/constants.ts (client-safe list for the UI).
const CONNECTORS: Partial<Record<SocialChannel, ChannelConnector>> = { GBP: gbpConnector };

/** null = no connector yet → the SocialPost is stored as MANUAL (copy button). */
export function getConnector(channel: SocialChannel): ChannelConnector | null {
  return CONNECTORS[channel] ?? null;
}
