import type { SocialChannel } from "@prisma/client";

/** `link` is the live blog URL, or null when the post wasn't published to WordPress. */
export type ChannelPublishInput = {
  clientAccountId: string;
  text: string;
  link: string | null;
  imageUrl?: string | null;
  /** The blog post's title (LinkedIn link card, Pin title, syndication post title). */
  title?: string | null;
};

/** One per social network. Add a file + register it in ./index.ts to ship a new channel. */
export interface ChannelConnector {
  channel: SocialChannel;
  isConnected(clientAccountId: string): Promise<boolean>;
  publish(input: ChannelPublishInput): Promise<{ externalId: string; url?: string }>;
}
