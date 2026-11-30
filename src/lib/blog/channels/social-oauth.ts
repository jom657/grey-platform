import type { SocialChannel } from "@prisma/client";
import { appCreds, providerForChannel } from "@/lib/social/providers";
import { freshAccessToken, getSocialConnection, isWhiteLabelClient, markSocialBroken, WHITE_LABEL_REFUSAL } from "@/lib/social/connection";
import { SocialError } from "@/lib/social/http";
import type { ChannelConnector } from "./types";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

/**
 * One connector per OAuth provider (LinkedIn, Pinterest, X, WordPress.com,
 * Blogger, Tumblr): publishes to the target the team picked in Blog settings.
 * White-label clients are never connected (Magnet's apps only).
 */
export function socialOAuthConnector(channel: SocialChannel): ChannelConnector {
  const p = providerForChannel(channel);
  if (!p) throw new Error(`No OAuth provider for ${channel}`);
  return {
    channel,
    async isConnected(clientAccountId) {
      if (!appCreds(p)) return false;
      const c = await getSocialConnection(clientAccountId, p.id);
      if (!c?.targetId || c.lastError) return false;
      return !(await isWhiteLabelClient(clientAccountId));
    },
    async publish({ clientAccountId, text, link, imageUrl, title }) {
      assertOutboundAllowed("social", clientAccountId);
      if (await isWhiteLabelClient(clientAccountId)) throw new Error(WHITE_LABEL_REFUSAL);
      const c = await getSocialConnection(clientAccountId, p.id);
      if (!c) throw new Error(`Connect ${p.label} in Blog settings first`);
      if (!c.targetId) throw new Error(`Pick where ${p.label} posts go in Blog settings`);
      if (c.lastError) throw new Error(c.lastError);
      try {
        const token = await freshAccessToken(p, c);
        return await p.publish(token, { accountId: c.accountId, targetId: c.targetId, targetUrl: c.targetUrl }, { text, link, imageUrl, title });
      } catch (e) {
        if (e instanceof SocialError && e.kind === "AUTH") await markSocialBroken(c.id, p.label);
        throw e;
      }
    },
  };
}
