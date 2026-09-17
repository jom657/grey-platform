import { isNegative, canAutoPost } from "@/lib/gbp/scheduler";

describe("isNegative", () => {
  it("flags reviews at or below threshold", () => {
    expect(isNegative(3, 3)).toBe(true);
    expect(isNegative(2, 3)).toBe(true);
    expect(isNegative(4, 3)).toBe(false);
  });
});

describe("canAutoPost guardrail", () => {
  const cfg = { replyMode: "AUTO_POST", autoPostMinStars: 4, negativeThreshold: 3 } as const;
  it("auto-posts only >= minStars AND above the negative threshold", () => {
    expect(canAutoPost(5, cfg)).toBe(true);
    expect(canAutoPost(4, cfg)).toBe(true);
    expect(canAutoPost(3, cfg)).toBe(false); // negative — never auto-post
    expect(canAutoPost(2, cfg)).toBe(false);
  });
  it("only fires in AUTO_POST mode", () => {
    expect(canAutoPost(5, { ...cfg, replyMode: "AUTO_DRAFT" })).toBe(false);
    expect(canAutoPost(5, { ...cfg, replyMode: "MANUAL" })).toBe(false);
  });
  it("respects a raised minStars", () => {
    expect(canAutoPost(4, { ...cfg, autoPostMinStars: 5 })).toBe(false);
    expect(canAutoPost(5, { ...cfg, autoPostMinStars: 5 })).toBe(true);
  });
  it("never posts at/below a raised negative threshold even if minStars is low", () => {
    expect(canAutoPost(4, { replyMode: "AUTO_POST", autoPostMinStars: 1, negativeThreshold: 4 })).toBe(false);
    expect(canAutoPost(5, { replyMode: "AUTO_POST", autoPostMinStars: 1, negativeThreshold: 4 })).toBe(true);
  });
});
