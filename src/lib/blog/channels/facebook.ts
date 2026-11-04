import { graphFetch } from "@/lib/meta/graph";
import type { ChannelConnector } from "./types";
import { pageCreds, usableMetaConnection, withMetaAuth } from "./meta-common";

// Posts to the client's Facebook Page: a link post when the blog is live
// (Facebook builds the card from the post's OG tags), else a photo post with
// the featured image, else text only.
export const facebookConnector: ChannelConnector = {
  channel: "FACEBOOK",
  async isConnected(clientAccountId) {
    return !!(await usableMetaConnection(clientAccountId));
  },
  async publish({ clientAccountId, text, link, imageUrl }) {
    const { connection, pageId, pageToken } = await pageCreds(clientAccountId);
    return withMetaAuth(connection.id, async () => {
      const r =
        !link && imageUrl
          ? await graphFetch<{ id: string; post_id?: string }>(`/${pageId}/photos`, {
              token: pageToken,
              method: "POST",
              params: { url: imageUrl, message: text },
              timeoutMs: 30_000,
            })
          : await graphFetch<{ id: string; post_id?: string }>(`/${pageId}/feed`, {
              token: pageToken,
              method: "POST",
              params: link ? { message: text, link } : { message: text },
              timeoutMs: 30_000,
            });
      const id = r.post_id ?? r.id;
      return { externalId: id, url: `https://www.facebook.com/${id}` };
    });
  },
};
