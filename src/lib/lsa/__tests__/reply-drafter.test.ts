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
});

describe("draftLeadReply fallback", () => {
  it("returns the raw template when ANTHROPIC_API_KEY is missing", async () => {
    const prev = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const out = await draftLeadReply({
      template: "Hi there!",
      leadMessage: "Do you fix leaks?",
    });
    expect(out).toBe("Hi there!");
    if (prev) process.env.ANTHROPIC_API_KEY = prev;
  });
});
