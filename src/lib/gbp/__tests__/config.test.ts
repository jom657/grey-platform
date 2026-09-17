import { pickGbpConfigPatch } from "@/lib/gbp/config";

describe("pickGbpConfigPatch", () => {
  it("keeps only whitelisted fields", () => {
    const out = pickGbpConfigPatch({
      enabled: true,
      replyMode: "AUTO_POST",
      // @ts-expect-error — not a config field
      hacker: "x",
    });
    expect(out).toEqual({ enabled: true, replyMode: "AUTO_POST" });
  });

  it("drops undefined values", () => {
    const out = pickGbpConfigPatch({ enabled: undefined, notifyDiscord: false });
    expect(out).toEqual({ notifyDiscord: false });
  });

  it("passes through the whatsapp toggle object", () => {
    const wa = { enabled: true, onNewReview: true, onNegativeReview: true, onAutoPosted: false };
    expect(pickGbpConfigPatch({ notifyWhatsapp: wa })).toEqual({ notifyWhatsapp: wa });
  });
});
