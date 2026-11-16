jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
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

describe("learnVoice runs on the Claude Code sidecar, never the API key", () => {
  const OLD = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CLAUDE_SIDECAR_URL = "https://sidecar";
    process.env.CLAUDE_SIDECAR_TOKEN = "t";
    process.env.ANTHROPIC_API_KEY = "k";
  });
  afterAll(() => { process.env = OLD; });

  it("sends the learn prompt to the sidecar and parses its result", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue('{"signature":"Mike","rules":"Short."}');
    expect(await learnVoice(ex)).toEqual({ signature: "Mike", rules: "Short." });
    const call = (runSidecarPrompt as jest.Mock).mock.calls[0][0];
    expect(call.skillName).toBe("gbp-reply-voice");
    expect(call.prompt).toBe(buildVoiceLearnPrompt(ex));
    expect(call.runId).toMatch(/^gbp-reply-voice-/);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns null when the sidecar errors, without falling back to the API", async () => {
    (runSidecarPrompt as jest.Mock).mockRejectedValue(new Error("usage cap"));
    expect(await learnVoice(ex)).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns null when the sidecar isn't configured", async () => {
    delete process.env.CLAUDE_SIDECAR_URL;
    expect(await learnVoice(ex)).toBeNull();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
