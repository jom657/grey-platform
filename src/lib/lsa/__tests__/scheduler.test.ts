import { classifyLatestConsumerMessage } from "@/lib/lsa/sync";
import type { ConversationEntry } from "@/lib/lsa/ads-types";

function entry(p: Partial<ConversationEntry>): ConversationEntry {
  return {
    googleConversationId: "x",
    leadResourceName: "r",
    channel: "MESSAGE",
    participantType: "CONSUMER",
    eventAt: "2026-09-05T10:00:00Z",
    text: "hi",
    callRecordingUrl: null,
    callDurationMillis: null,
    ...p,
  };
}

describe("classifyLatestConsumerMessage", () => {
  it("detects a consumer reply after our advertiser message", () => {
    const r = classifyLatestConsumerMessage([
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
      entry({ participantType: "ADVERTISER", eventAt: "2026-09-05T10:01:00Z", text: "Hi!" }),
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:05:00Z", text: "Yes please" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(true);
    expect(r.latestConsumerText).toBe("Yes please");
  });
  it("returns false when we haven't replied yet", () => {
    const r = classifyLatestConsumerMessage([
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(false);
    expect(r.latestConsumerText).toBe("Do you fix leaks?");
  });
  it("sorts entries internally, regardless of array order", () => {
    // Entries deliberately passed OUT of chronological order: the latest
    // consumer reply is first in the array, and the advertiser message
    // (which chronologically comes before it) is last. If the internal
    // .sort() were removed, this would misclassify the reply as coming
    // before our message.
    const r = classifyLatestConsumerMessage([
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:05:00Z", text: "Yes please" }),
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
      entry({ participantType: "ADVERTISER", eventAt: "2026-09-05T10:01:00Z", text: "Hi!" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(true);
    expect(r.latestConsumerText).toBe("Yes please");
  });
});
