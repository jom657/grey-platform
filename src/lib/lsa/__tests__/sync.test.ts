import {
  isActiveClient,
  needsConversationFetch,
  needsFirstReply,
  classifyLatestConsumerMessage,
} from "@/lib/lsa/sync";
import { LsaLeadStatus } from "@prisma/client";
import type { ConversationEntry } from "@/lib/lsa/ads-types";

describe("isActiveClient", () => {
  it("treats null and true as active, false as cancelled", () => {
    expect(isActiveClient(null)).toBe(true);
    expect(isActiveClient(true)).toBe(true);
    expect(isActiveClient(false)).toBe(false);
  });
});

describe("needsConversationFetch", () => {
  const now = new Date("2026-09-05T12:00:00Z");
  it("fetches for a brand-new lead (no row)", () => {
    expect(needsConversationFetch(null, now)).toBe(true);
  });
  it("never fetches terminal leads", () => {
    expect(
      needsConversationFetch(
        { status: LsaLeadStatus.BOOKED, firstAutoReplyAt: new Date(), lastSyncedAt: new Date() },
        now
      )
    ).toBe(false);
    expect(
      needsConversationFetch(
        { status: LsaLeadStatus.ARCHIVED, firstAutoReplyAt: null, lastSyncedAt: null },
        now
      )
    ).toBe(false);
  });
  it("always fetches un-replied NEW leads (fast path)", () => {
    expect(
      needsConversationFetch(
        {
          status: LsaLeadStatus.NEW,
          firstAutoReplyAt: null,
          lastSyncedAt: new Date("2026-09-05T11:59:00Z"),
        },
        now
      )
    ).toBe(true);
  });
  it("skips recently-synced replied leads within the freshness window", () => {
    expect(
      needsConversationFetch(
        {
          status: LsaLeadStatus.NEW,
          firstAutoReplyAt: new Date(),
          lastSyncedAt: new Date("2026-09-05T11:58:00Z"),
        },
        now,
        9 * 60_000
      )
    ).toBe(false);
  });
  it("re-fetches replied leads once past the freshness window", () => {
    expect(
      needsConversationFetch(
        {
          status: LsaLeadStatus.RESPONDED,
          firstAutoReplyAt: new Date(),
          lastSyncedAt: new Date("2026-09-05T11:40:00Z"),
        },
        now,
        9 * 60_000
      )
    ).toBe(true);
  });
});

describe("needsFirstReply", () => {
  it("is true only for un-replied NEW leads with no advertiser message", () => {
    expect(needsFirstReply({ status: LsaLeadStatus.NEW, firstAutoReplyAt: null }, false)).toBe(true);
    expect(needsFirstReply({ status: LsaLeadStatus.NEW, firstAutoReplyAt: null }, true)).toBe(false);
    expect(needsFirstReply({ status: LsaLeadStatus.NEW, firstAutoReplyAt: new Date() }, false)).toBe(
      false
    );
    expect(needsFirstReply({ status: LsaLeadStatus.RESPONDED, firstAutoReplyAt: null }, false)).toBe(
      false
    );
  });
});

describe("classifyLatestConsumerMessage", () => {
  function e(p: Partial<ConversationEntry>): ConversationEntry {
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
  it("detects a consumer reply after our advertiser message, order-independent", () => {
    const r = classifyLatestConsumerMessage([
      e({ participantType: "CONSUMER", eventAt: "2026-09-05T10:05:00Z", text: "Yes please" }),
      e({ participantType: "ADVERTISER", eventAt: "2026-09-05T10:01:00Z", text: "Hi!" }),
      e({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(true);
    expect(r.latestConsumerText).toBe("Yes please");
  });
});
