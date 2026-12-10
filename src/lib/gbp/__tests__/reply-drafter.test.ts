jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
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

describe("drafting runs on the Claude Code sidecar, never the API key", () => {
  const OLD = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CLAUDE_SIDECAR_URL = "https://sidecar";
    process.env.CLAUDE_SIDECAR_TOKEN = "t";
    process.env.ANTHROPIC_API_KEY = "k";
  });
  afterAll(() => { process.env = OLD; });

  it("sends the reply prompt to the sidecar and returns its text", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue("  Thanks Jane, glad you loved it!  ");
    expect(await draftReviewReply(positive, { examples })).toBe("Thanks Jane, glad you loved it!");
    const call = (runSidecarPrompt as jest.Mock).mock.calls[0][0];
    expect(call.skillName).toBe("gbp-review-reply");
    expect(call.prompt).toBe(buildReplyPrompt(positive, { examples }));
    expect(call.runId).toMatch(/^gbp-review-reply-/);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("passes the usage context to the sidecar call, and none when not given", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue("Thanks");
    await draftReviewReply(positive, { examples }, { clientAccountId: "c1" });
    expect((runSidecarPrompt as jest.Mock).mock.calls[0][0].usage).toEqual({ clientAccountId: "c1" });
    await draftReviewReply(positive, { examples });
    expect((runSidecarPrompt as jest.Mock).mock.calls[1][0]).not.toHaveProperty("usage");
  });

  it("keeps the client's dashes when examples are given, strips them otherwise", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue("Thanks — see you soon");
    expect(await draftReviewReply(positive, { examples })).toBe("Thanks — see you soon");
    expect(await draftReviewReply(positive, {})).toBe("Thanks, see you soon");
  });

  it("falls back to the template when the sidecar errors or returns nothing, never the API", async () => {
    (runSidecarPrompt as jest.Mock).mockRejectedValueOnce(new Error("usage cap")).mockResolvedValueOnce("   ");
    expect(await draftReviewReply(positive, null)).toBe(fallbackReply(positive));
    expect(await draftReviewReply(positive, null)).toBe(fallbackReply(positive));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("falls back to the template when the sidecar isn't configured", async () => {
    delete process.env.CLAUDE_SIDECAR_TOKEN;
    const out = await draftReviewReply(positive, null);
    expect(out).toContain("Jane");
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
