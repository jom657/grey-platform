import type { SocialChannel } from "@prisma/client";
import type { ChannelConnector } from "./types";
import { gbpConnector } from "./gbp";
import { facebookConnector } from "./facebook";
import { instagramConnector } from "./instagram";
import { socialOAuthConnector } from "./social-oauth";

export type { ChannelConnector, ChannelPublishInput } from "./types";

// Keep in sync with CONNECTED_CHANNELS in src/lib/blog/constants.ts (client-safe list for the UI).
const CONNECTORS: Partial<Record<SocialChannel, ChannelConnector>> = {
  GBP: gbpConnector,
  FACEBOOK: facebookConnector,
  INSTAGRAM: instagramConnector,
  LINKEDIN: socialOAuthConnector("LINKEDIN"),
  PINTEREST: socialOAuthConnector("PINTEREST"),
  X: socialOAuthConnector("X"),
  WORDPRESS_COM: socialOAuthConnector("WORDPRESS_COM"),
  BLOGGER: socialOAuthConnector("BLOGGER"),
  TUMBLR: socialOAuthConnector("TUMBLR"),
};

/** null = no connector yet → the SocialPost is stored as MANUAL (copy button). */
export function getConnector(channel: SocialChannel): ChannelConnector | null {
  return CONNECTORS[channel] ?? null;
}
