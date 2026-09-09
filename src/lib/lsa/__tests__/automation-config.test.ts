import { parseBusinessHours, configToDrafterConfig } from "@/lib/lsa/automation-config";

describe("parseBusinessHours", () => {
  it("accepts valid hours", () => {
    expect(parseBusinessHours({ start: 9, end: 17 })).toEqual({ start: 9, end: 17 });
  });
  it("rejects malformed hours", () => {
    expect(parseBusinessHours(null)).toBeNull();
    expect(parseBusinessHours({ start: "9" })).toBeNull();
    expect(parseBusinessHours({ start: 9 })).toBeNull();
  });
});

describe("configToDrafterConfig", () => {
  it("maps a config row into the drafter shape", () => {
    const row = {
      initialTemplate: "Hi!",
      afterHoursTemplate: "Closed",
      noPhoneTemplate: "Number?",
      followups: [{ delayMinutes: 5, template: "ping" }],
      businessHours: { start: 8, end: 18 },
      timezone: "America/Chicago",
      businessInfo: "Acme",
      replyInstructions: "warm",
    } as never;
    const d = configToDrafterConfig(row);
    expect(d.initialTemplate).toBe("Hi!");
    expect(d.businessHours).toEqual({ start: 8, end: 18 });
    expect(d.timezone).toBe("America/Chicago");
  });
});
