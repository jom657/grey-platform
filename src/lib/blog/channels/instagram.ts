import { createIgContainer, publishIgContainer, waitForIgContainer } from "@/lib/meta/instagram";
import { SHARE_GATE_MESSAGE } from "@/lib/meta/share-messages";
import type { ChannelConnector } from "./types";
import { pageCreds, usableMetaConnection, withMetaAuth } from "./meta-common";

// Posts the featured image with the caption to the Instagram account linked to
// the client's Page. Instagram can't link out, so the blog link isn't used.
export const instagramConnector: ChannelConnector = {
  channel: "INSTAGRAM",
  async isConnected(clientAccountId) {
    return !!(await usableMetaConnection(clientAccountId))?.igUserId;
  },
  async publish({ clientAccountId, text, imageUrl }) {
    if (!imageUrl) throw new Error("Instagram needs a featured image");
    const { connection, pageToken } = await pageCreds(clientAccountId);
    const igUserId = connection.igUserId;
    if (!igUserId) throw new Error(SHARE_GATE_MESSAGE.NO_INSTAGRAM);
    return withMetaAuth(connection.id, async () => {
      const containerId = await createIgContainer({ igUserId, pageToken, params: { image_url: imageUrl, caption: text } });
      const state = await waitForIgContainer(containerId, pageToken);
      if (state === "IN_PROGRESS") throw new Error("Instagram is still processing the image. Try again in a minute.");
      if (state === "PUBLISHED") return { externalId: containerId };
      const r = await publishIgContainer(igUserId, pageToken, containerId);
      return { externalId: r.mediaId, url: r.url ?? undefined };
    });
  },
};
