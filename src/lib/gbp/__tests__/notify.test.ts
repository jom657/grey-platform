import { shouldSendWhatsapp, parseGbpWhatsapp } from "@/lib/gbp/notify";
import { gbpAlertContent } from "@/lib/gbp/format";
import type { GbpReviewRecord } from "@prisma/client";

describe("shouldSendWhatsapp", () => {
  const wa = { enabled: true, onNewReview: false, onNegativeReview: true, onAutoPosted: false };
  it("respects per-event toggles", () => {
    expect(shouldSendWhatsapp(wa, "negative")).toBe(true);
    expect(shouldSendWhatsapp(wa, "new")).toBe(false);
  });
  it("master enabled gates all events", () => {
    expect(shouldSendWhatsapp({ ...wa, enabled: false }, "negative")).toBe(false);
  });
});

describe("parseGbpWhatsapp", () => {
  it("falls back to defaults for junk input", () => {
    expect(parseGbpWhatsapp(null)).toEqual({ enabled: false, onNewReview: false, onNegativeReview: true, onAutoPosted: false });
  });
  it("reads provided booleans", () => {
    const p = parseGbpWhatsapp({ enabled: true, onNewReview: true, onNegativeReview: false, onAutoPosted: true });
    expect(p).toEqual({ enabled: true, onNewReview: true, onNegativeReview: false, onAutoPosted: true });
  });
});

describe("gbpAlertContent", () => {
  const rec = { reviewer: "Bob", starRating: 2, comment: "Late and pricey" } as GbpReviewRecord;
  it("frames negatives with a warning", () => {
    const { subject, body } = gbpAlertContent("negative", rec);
    expect(subject).toContain("⚠️");
    expect(body).toContain("Bob");
    expect(body).toContain("Late and pricey");
  });
  it("marks auto-posted replies", () => {
    expect(gbpAlertContent("autoPosted", { ...rec, starRating: 5 } as GbpReviewRecord).subject).toContain("Auto-replied");
  });
});
