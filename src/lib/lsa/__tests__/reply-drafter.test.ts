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

describe("draftLeadReply fallback", () => {
  it("returns the raw template when ANTHROPIC_API_KEY is missing", async () => {
    const prev = process.env.ANTHROPIC_API_KEY;
    try {
      delete process.env.ANTHROPIC_API_KEY;
      const out = await draftLeadReply({
        template: "Hi there!",
        leadMessage: "Do you fix leaks?",
      });
      expect(out).toBe("Hi there!");
    } finally {
      if (prev !== undefined) process.env.ANTHROPIC_API_KEY = prev;
      else delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("returns the raw template when leadMessage is empty or whitespace, without any network call", async () => {
    const out = await draftLeadReply({
      template: "Hi there!",
      leadMessage: "   ",
    });
    expect(out).toBe("Hi there!");
  });
});
