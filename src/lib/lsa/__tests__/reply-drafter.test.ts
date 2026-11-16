jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
const mockCreate = jest.fn();
jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { isAfterHours, selectTemplate, draftLeadReply } from "@/lib/lsa/reply-drafter";

const cfg = {
  initialTemplate: "Hi {name}, thanks for reaching out!",
  afterHoursTemplate: "Thanks! We're closed now, we'll reply in the morning.",
  noPhoneTemplate: "Thanks! What's the best number to reach you?",
  businessHours: { start: 9, end: 17 },
  timezone: "America/New_York",
  businessInfo: "Acme Plumbing",
  replyInstructions: "Warm, concise.",
};

describe("template selection", () => {
  it("uses noPhone template when the lead has no phone", () => {
    const r = selectTemplate(cfg, { phone: null }, new Date("2026-09-05T14:00:00Z"));
    expect(r.variant).toBe("noPhone");
    expect(r.template).toBe(cfg.noPhoneTemplate);
  });

  it("uses afterHours template outside business hours", () => {
    // 03:00 UTC = 23:00 previous day ET → after hours
    const r = selectTemplate(cfg, { phone: "+1555" }, new Date("2026-09-05T03:00:00Z"));
    expect(r.variant).toBe("afterHours");
  });

  it("uses initial template during business hours with a phone", () => {
    // 16:00 UTC = 12:00 ET → open
    const r = selectTemplate(cfg, { phone: "+1555" }, new Date("2026-09-05T16:00:00Z"));
    expect(r.variant).toBe("initial");
  });

  it("isAfterHours returns false when no hours configured", () => {
    expect(isAfterHours(new Date(), null, "America/New_York")).toBe(false);
  });

  it("isAfterHours returns false (no throw) for an invalid IANA timezone", () => {
    expect(isAfterHours(new Date(), { start: 9, end: 17 }, "Not/AZone")).toBe(false);
  });

  // Discriminating cases: UTC and ET must land on opposite sides of the
  // [9,17) boundary, so a regression that dropped `timeZone: timezone`
  // from Intl.DateTimeFormat (i.e. used the raw UTC hour instead) would
  // fail these even though it would still pass the cases above.
  it("uses afterHours when ET hour is out of range but raw UTC hour would be in range", () => {
    // 09:30 UTC = 05:30 ET (EDT, UTC-4) → after hours.
    // If timezone were ignored, the raw UTC hour (9) would read as "initial".
    const r = selectTemplate(cfg, { phone: "+1555" }, new Date("2026-09-05T09:30:00Z"));
    expect(r.variant).toBe("afterHours");
  });

  it("uses initial when ET hour is in range but raw UTC hour would be out of range", () => {
    // 18:00 UTC = 14:00 ET (EDT, UTC-4) → open.
    // If timezone were ignored, the raw UTC hour (18) would read as "afterHours".
    const r = selectTemplate(cfg, { phone: "+1555" }, new Date("2026-09-05T18:00:00Z"));
    expect(r.variant).toBe("initial");
  });
});

describe("draftLeadReply runs on the Claude Code sidecar, never the API key", () => {
  const OLD = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CLAUDE_SIDECAR_URL = "https://sidecar";
    process.env.CLAUDE_SIDECAR_TOKEN = "t";
    process.env.ANTHROPIC_API_KEY = "k";
  });
  afterAll(() => { process.env = OLD; });

  it("sends the personalize prompt to the sidecar and returns its text", async () => {
    (runSidecarPrompt as jest.Mock).mockResolvedValue("  Hi Sam, yes we fix leaks! What's a good time to call?  ");
    const out = await draftLeadReply({ template: "Hi there!", leadMessage: "Do you fix leaks?", contactName: "Sam" });
    expect(out).toBe("Hi Sam, yes we fix leaks! What's a good time to call?");
    const call = (runSidecarPrompt as jest.Mock).mock.calls[0][0];
    expect(call.skillName).toBe("lsa-lead-reply");
    expect(call.runId).toMatch(/^lsa-lead-reply-/);
    expect(call.prompt).toContain("Do you fix leaks?");
    expect(call.prompt).toContain("TEMPLATE:\nHi there!");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns the raw template when the sidecar isn't configured", async () => {
    delete process.env.CLAUDE_SIDECAR_TOKEN;
    expect(await draftLeadReply({ template: "Hi there!", leadMessage: "Do you fix leaks?" })).toBe("Hi there!");
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns the raw template when the sidecar errors or returns nothing, never the API", async () => {
    (runSidecarPrompt as jest.Mock).mockRejectedValueOnce(new Error("usage cap")).mockResolvedValueOnce("  ");
    expect(await draftLeadReply({ template: "Hi there!", leadMessage: "Leak" })).toBe("Hi there!");
    expect(await draftLeadReply({ template: "Hi there!", leadMessage: "Leak" })).toBe("Hi there!");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns the raw template when leadMessage is empty or whitespace, without any call", async () => {
    expect(await draftLeadReply({ template: "Hi there!", leadMessage: "   " })).toBe("Hi there!");
    expect(runSidecarPrompt).not.toHaveBeenCalled();
  });
});
