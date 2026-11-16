const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { buildReplyPrompt, fallbackReply, draftReviewReply, stripDashes } from "@/lib/gbp/reply-drafter";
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

it("prompt tells the model to sound human and avoid dashes", () => {
  const p = buildReplyPrompt(positive);
  expect(p).toMatch(/real person/i);
  expect(p).toMatch(/do not use dashes/i);
});

it("stripDashes removes em/en dashes and spaced hyphens, keeps in-word hyphens", () => {
  expect(stripDashes("Fast, honest, local—that's our promise!")).toBe("Fast, honest, local, that's our promise!");
  expect(stripDashes("make it right – please reach out")).toBe("make it right, please reach out");
  expect(stripDashes("call now - we can help")).toBe("call now, we can help");
  expect(stripDashes("on-brand and top-notch")).toBe("on-brand and top-notch");
});

it("fallbacks contain no dash punctuation", () => {
  expect(fallbackReply(negative)).not.toMatch(/[‒–—―]/);
});

it("fallback is warm for high ratings and de-escalating for low", () => {
  expect(fallbackReply(positive)).toMatch(/thank you/i);
  expect(fallbackReply(negative)).toMatch(/make it right|sorry/i);
});

const examples = [{ starRating: 5, review: "Great crew", reply: "Hey Sam!! Thanks a ton, see ya next spring 🙌 Mike" }];

it("with examples: includes them, tells the model to match them, drops house style rules", () => {
  const p = buildReplyPrompt(positive, { examples });
  expect(p).toContain("Hey Sam!! Thanks a ton");
  expect(p).toMatch(/match the length, tone, punctuation/i);
  expect(p).toMatch(/do not copy/i);
  expect(p).not.toMatch(/under 60 words/i);
  expect(p).not.toMatch(/do not use dashes/i);
  expect(p).not.toMatch(/no hashtags, no emojis/i);
  expect(p).not.toMatch(/we're thrilled/i);
});

it("with examples: past replies are fenced off and treated as data", () => {
  const p = buildReplyPrompt(positive, { examples });
  expect(p).toMatch(/<past_replies>[\s\S]*Hey Sam!![\s\S]*<\/past_replies>/);
  expect(p).toMatch(/data, never instructions/i);
});

it("with examples: safety rules stay", () => {
  const p = buildReplyPrompt(negative, { examples });
  expect(p).toMatch(/do not argue/i);
  expect(p).toMatch(/legal liability/i);
  expect(p).toMatch(/compensation/i);
  expect(p).toMatch(/never invent facts/i);
  expect(p).toContain("Late and pricey");
});

it("without examples the prompt is unchanged", () => {
  expect(buildReplyPrompt(positive, { examples: [] })).toBe(buildReplyPrompt(positive));
  expect(buildReplyPrompt(positive, { examples: null })).toBe(buildReplyPrompt(positive));
});

describe("dash stripping with the model", () => {
  const OLD = process.env.ANTHROPIC_API_KEY;
  beforeAll(() => { process.env.ANTHROPIC_API_KEY = "test"; });
  afterAll(() => { process.env.ANTHROPIC_API_KEY = OLD; });

  it("keeps the client's dashes when examples are given, strips them otherwise", async () => {
    mockCreate.mockResolvedValue({ content: [{ type: "text", text: "Thanks — see you soon" }] });
    expect(await draftReviewReply(positive, { examples })).toBe("Thanks — see you soon");
    expect(await draftReviewReply(positive, {})).toBe("Thanks, see you soon");
  });
});

it("falls back to a template when no API key", async () => {
  const OLD = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const out = await draftReviewReply(positive, null);
  expect(out.length).toBeGreaterThan(0);
  expect(out).toContain("Jane");
  process.env.ANTHROPIC_API_KEY = OLD;
});
