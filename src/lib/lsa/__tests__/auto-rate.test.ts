import {
  buildJudgePrompt,
  parseJudgment,
  isEligibleForRating,
} from "@/lib/lsa/auto-rate";

describe("buildJudgePrompt", () => {
  it("includes business info, rate instructions and a sensitivity line", () => {
    const p = buildJudgePrompt({
      conversationText: "Consumer: hi",
      service: "HVAC",
      businessInfo: "We serve Austin only.",
      rateInstructions: "Archive out-of-area leads.",
      sensitivity: 70,
    });
    expect(p).toContain("We serve Austin only.");
    expect(p).toContain("Archive out-of-area leads.");
    expect(p).toContain("70");
    expect(p).toContain("HVAC");
  });
});

describe("parseJudgment", () => {
  it("maps VALID → GOOD", () => {
    const j = parseJudgment(
      '{"reasonCategory":"VALID","rationale":"real customer","confidence":90}'
    );
    expect(j).toEqual({
      rating: "GOOD",
      reasonCategory: "VALID",
      rationale: "real customer",
      confidence: 90,
    });
  });
  it("maps a bad category → BAD", () => {
    const j = parseJudgment(
      '{"reasonCategory":"OUT_OF_AREA","rationale":"in Dallas","confidence":80}'
    );
    expect(j?.rating).toBe("BAD");
    expect(j?.reasonCategory).toBe("OUT_OF_AREA");
  });
  it("tolerates surrounding prose and clamps confidence", () => {
    const j = parseJudgment(
      'Here you go: {"reasonCategory":"SPAM","rationale":"bot","confidence":150}'
    );
    expect(j?.rating).toBe("BAD");
    expect(j?.confidence).toBe(100);
  });
  it("returns null for an unknown category", () => {
    expect(
      parseJudgment('{"reasonCategory":"NOPE","rationale":"x","confidence":50}')
    ).toBeNull();
  });
  it("returns null for malformed JSON", () => {
    expect(parseJudgment("not json")).toBeNull();
  });
});

describe("isEligibleForRating", () => {
  const base = {
    leadType: "MESSAGE",
    feedbackSubmitted: false,
    ratingProposal: null as string | null,
    ratingDismissedAt: null as Date | null,
  };
  const cfg = { rateMessageAnalysis: true, rateCallAnalysis: false };
  it("true for a fresh message lead with a conversation", () => {
    expect(isEligibleForRating(base, cfg, true)).toBe(true);
  });
  it("false without a conversation", () => {
    expect(isEligibleForRating(base, cfg, false)).toBe(false);
  });
  it("false when already submitted", () => {
    expect(isEligibleForRating({ ...base, feedbackSubmitted: true }, cfg, true)).toBe(false);
  });
  it("false when a proposal already exists", () => {
    expect(isEligibleForRating({ ...base, ratingProposal: "BAD" }, cfg, true)).toBe(false);
  });
  it("false when dismissed", () => {
    expect(isEligibleForRating({ ...base, ratingDismissedAt: new Date() }, cfg, true)).toBe(false);
  });
  it("false when message analysis is off", () => {
    expect(
      isEligibleForRating(base, { rateMessageAnalysis: false, rateCallAnalysis: false }, true)
    ).toBe(false);
  });
  it("false for a call lead when call analysis is off", () => {
    expect(isEligibleForRating({ ...base, leadType: "PHONE_CALL" }, cfg, true)).toBe(false);
  });
  it("true for a call lead with a transcript when call analysis is on", () => {
    expect(
      isEligibleForRating(
        { ...base, leadType: "PHONE_CALL" },
        { rateMessageAnalysis: false, rateCallAnalysis: true },
        true
      )
    ).toBe(true);
  });
});
