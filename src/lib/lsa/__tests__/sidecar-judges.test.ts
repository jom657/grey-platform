/**
 * @jest-environment node
 */
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/lsa/ads-api", () => ({ downloadRecording: jest.fn() }));
jest.mock("@/lib/lsa/recordings-drive", () => ({ resolveLsaRecordingsFolder: jest.fn(), uploadCallRecording: jest.fn() }));
jest.mock("@/lib/agents/ingestion/extractors/transcribe", () => ({ transcribeFile: jest.fn() }));
const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { summarizeCall, buildCallSummaryPrompt } from "@/lib/lsa/call-intel";
import { judgeLead, buildJudgePrompt } from "@/lib/lsa/auto-rate";

const judgeInput = { conversationText: "Need a plumber in Dallas", service: "plumbing", businessInfo: "Austin only", rateInstructions: null, sensitivity: 50 };

describe("LSA call summaries and auto-rating run on the Claude Code sidecar, never the API key", () => {
  const OLD = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CLAUDE_SIDECAR_URL = "https://sidecar";
    process.env.CLAUDE_SIDECAR_TOKEN = "t";
    process.env.ANTHROPIC_API_KEY = "k";
  });
  afterAll(() => { process.env = OLD; });

  it("summarizeCall sends its prompt to the sidecar and parses the result", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue('{"category":"WON","summary":"Booked a repair."}');
    expect(await summarizeCall("transcript", "Acme")).toEqual({ category: "WON", summary: "Booked a repair." });
    const call = (runSidecarPrompt as jest.Mock).mock.calls[0][0];
    expect(call.skillName).toBe("lsa-call-summary");
    expect(call.runId).toMatch(/^lsa-call-summary-/);
    expect(call.prompt).toBe(buildCallSummaryPrompt("transcript", "Acme"));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("judgeLead sends its prompt to the sidecar and parses the result", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue('{"reasonCategory":"OUT_OF_AREA","rationale":"Dallas","confidence":90}');
    expect(await judgeLead(judgeInput)).toEqual({ rating: "BAD", reasonCategory: "OUT_OF_AREA", rationale: "Dallas", confidence: 90 });
    const call = (runSidecarPrompt as jest.Mock).mock.calls[0][0];
    expect(call.skillName).toBe("lsa-lead-rating");
    expect(call.runId).toMatch(/^lsa-lead-rating-/);
    expect(call.prompt).toBe(buildJudgePrompt(judgeInput));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("both return null when the sidecar errors, without falling back to the API", async () => {
    (runSidecarPrompt as jest.Mock).mockRejectedValue(new Error("usage cap"));
    expect(await summarizeCall("transcript", null)).toBeNull();
    expect(await judgeLead(judgeInput)).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("both return null without calling anything when the sidecar isn't configured", async () => {
    delete process.env.CLAUDE_SIDECAR_URL;
    expect(await summarizeCall("transcript", null)).toBeNull();
    expect(await judgeLead(judgeInput)).toBeNull();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("both skip empty input without calling the sidecar", async () => {
    expect(await summarizeCall("   ", null)).toBeNull();
    expect(await judgeLead({ ...judgeInput, conversationText: " " })).toBeNull();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
  });
});
