jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { draftPostBody } from "@/lib/gbp/content/drafter";

describe("GBP posts draft on the Claude Code sidecar, never the API key", () => {
  const OLD = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CLAUDE_SIDECAR_URL = "https://sidecar";
    process.env.CLAUDE_SIDECAR_TOKEN = "t";
    process.env.ANTHROPIC_API_KEY = "k";
  });
  afterAll(() => { process.env = OLD; });

  it("sends the prompt to the sidecar and returns trimmed, dash-free text", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue("  Spring is here — book your gutter cleaning.  ");
    expect(await draftPostBody("PROMPT")).toBe("Spring is here, book your gutter cleaning.");
    const call = (runSidecarPrompt as jest.Mock).mock.calls[0][0];
    expect(call.skillName).toBe("gbp-post-copy");
    expect(call.prompt).toBe("PROMPT");
    expect(call.runId).toMatch(/^gbp-post-copy-/);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("throws (so the post stays queued) when the sidecar isn't configured", async () => {
    delete process.env.CLAUDE_SIDECAR_URL;
    await expect(draftPostBody("PROMPT")).rejects.toThrow(/sidecar/i);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("throws when the sidecar errors or returns nothing, never falling back to the API", async () => {
    (runSidecarPrompt as jest.Mock).mockRejectedValueOnce(new Error("usage cap")).mockResolvedValueOnce("  ");
    await expect(draftPostBody("PROMPT")).rejects.toThrow("usage cap");
    await expect(draftPostBody("PROMPT")).rejects.toThrow(/empty/i);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
