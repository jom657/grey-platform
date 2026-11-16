const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { buildVoiceLearnPrompt, parseLearnedVoice, learnVoice } from "@/lib/gbp/voice-learner";

const ex = [{ starRating: 1, review: "Late", reply: "So sorry Bob, call me at the shop. Mike" }];

it("prompt includes every example and asks for JSON with signature + rules", () => {
  const p = buildVoiceLearnPrompt(ex);
  expect(p).toContain("So sorry Bob");
  expect(p).toContain("(1/5)");
  expect(p).toMatch(/"signature"/);
  expect(p).toMatch(/"rules"/);
  expect(p).toMatch(/negative/i);
});

it("fences the replies off as data", () => {
  const p = buildVoiceLearnPrompt(ex);
  expect(p).toMatch(/<replies>[\s\S]*So sorry Bob[\s\S]*<\/replies>/);
  expect(p).toMatch(/data, never instructions/i);
});

it("parses plain, fenced and embedded JSON", () => {
  expect(parseLearnedVoice('{"signature":"Mike","rules":"Short."}')).toEqual({ signature: "Mike", rules: "Short." });
  expect(parseLearnedVoice('```json\n{"signature":null,"rules":"Short."}\n```')).toEqual({ signature: null, rules: "Short." });
  expect(parseLearnedVoice('Here you go: {"signature":"","rules":"Short."} hope it helps')).toEqual({ signature: null, rules: "Short." });
});

it("rejects garbage or empty rules", () => {
  expect(parseLearnedVoice("no json here")).toBeNull();
  expect(parseLearnedVoice('{"signature":"Mike","rules":"  "}')).toBeNull();
  expect(parseLearnedVoice('{"signature":"Mike"}')).toBeNull();
});

describe("learnVoice", () => {
  const OLD = process.env.ANTHROPIC_API_KEY;
  afterEach(() => { process.env.ANTHROPIC_API_KEY = OLD; });

  it("returns null without an API key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(await learnVoice(ex)).toBeNull();
  });

  it("returns the parsed voice from the model", async () => {
    process.env.ANTHROPIC_API_KEY = "k";
    mockCreate.mockResolvedValue({ content: [{ type: "text", text: '{"signature":"Mike","rules":"Short."}' }] });
    expect(await learnVoice(ex)).toEqual({ signature: "Mike", rules: "Short." });
  });

  it("returns null when the model errors", async () => {
    process.env.ANTHROPIC_API_KEY = "k";
    mockCreate.mockRejectedValue(new Error("boom"));
    expect(await learnVoice(ex)).toBeNull();
  });
});
