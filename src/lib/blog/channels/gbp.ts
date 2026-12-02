import { getAgencyForClient } from "@/lib/agencies/agency";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { createLocalPost } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import type { ChannelConnector } from "./types";

// Publishes straight through the GBP API and records only in SocialPost —
// never touches the GBP Posts automation's GbpPost queue.
export const gbpConnector: ChannelConnector = {
  channel: "GBP",
  async isConnected(clientAccountId) {
    if (!(await isGbpConfigured({ clientAccountId }))) return false;
    return (await getClientGbpLocationNames(clientAccountId)).length > 0;
  },
  async publish({ clientAccountId, text, link, imageUrl }) {
    if (!(await isGbpConfigured({ clientAccountId }))) throw new Error("This client's agency has no working GBP login");
    const [location] = await getClientGbpLocationNames(clientAccountId);
    if (!location) {
      const agency = await getAgencyForClient(clientAccountId);
      throw new Error(
        agency.kind === "WHITE_LABEL"
          ? `No GBP location for this client. Check ${agency.name}'s Google login, its GBP feature and the client's location id.`
          : "No GBP location linked to this client (Tools → GBP)",
      );
    }
    // The location came from this client's own ids, so the post runs on its login.
    const name = await createLocalPost(location, {
      clientAccountId,
      summary: text,
      cta: link ? { actionType: "LEARN_MORE", url: link } : null,
      mediaSourceUrl: imageUrl ?? null,
    });
    return { externalId: name };
  },
};
