import { buildReplyPrompt, fallbackReply, draftReviewReply } from "@/lib/gbp/reply-drafter";
import type { GbpReview } from "@/lib/gbp/types";

const positive: GbpReview = {
  reviewId: "r",
  name: "accounts/1/locations/2",
  reviewer: "Jane",
  starRating: 5,
  comment: "Loved it",
  createTime: "t",
  reply: null,
};
const negative: GbpReview = { ...positive, reviewer: "Bob", starRating: 2, comment: "Late and pricey" };

it("prompt includes the review, rating, and business info", () => {
  const p = buildReplyPrompt(positive, "We do roofing in Austin.");
  expect(p).toContain("Loved it");
  expect(p).toContain("Austin");
  expect(p).toContain("5/5");
});

it("injects signature and style instructions from the options object", () => {
  const p = buildReplyPrompt(positive, {
    businessInfo: "Roofing co",
    signature: "— The Founders Team",
    replyInstructions: "Never mention pricing",
  });
  expect(p).toContain("Roofing co");
  expect(p).toContain("— The Founders Team");
  expect(p).toContain("Never mention pricing");
});

it("fallback is warm for high ratings and de-escalating for low", () => {
  expect(fallbackReply(positive)).toMatch(/thank you/i);
  expect(fallbackReply(negative)).toMatch(/make it right|sorry/i);
});

it("falls back to a template when no API key", async () => {
  const OLD = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const out = await draftReviewReply(positive, null);
  expect(out.length).toBeGreaterThan(0);
  expect(out).toContain("Jane");
  process.env.ANTHROPIC_API_KEY = OLD;
});
