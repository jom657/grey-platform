import { zonedNaiveToUtc } from "@/lib/lsa/tz";

describe("zonedNaiveToUtc", () => {
  it("interprets a naive time in the given IANA zone (EDT, UTC-4)", () => {
    // 2026-09-21 19:18:11 in New York (EDT) === 2026-09-21 23:18:11 UTC
    const d = zonedNaiveToUtc("2026-09-21 19:18:11", "America/New_York")!;
    expect(d.toISOString()).toBe("2026-09-21T23:18:11.000Z");
  });

  it("handles a positive offset zone (Manila, UTC+8)", () => {
    // 2026-09-21 19:18:11 in Manila === 2026-09-21 11:18:11 UTC
    const d = zonedNaiveToUtc("2026-09-21 19:18:11", "Asia/Manila")!;
    expect(d.toISOString()).toBe("2026-09-21T11:18:11.000Z");
  });

  it("accepts the 'T' separator and fractional seconds", () => {
    const d = zonedNaiveToUtc("2026-09-21T19:18:11.059039", "America/New_York")!;
    expect(d.toISOString()).toBe("2026-09-21T23:18:11.000Z");
  });

  it("treats the value as UTC when no timezone is given", () => {
    const d = zonedNaiveToUtc("2026-09-21 19:18:11")!;
    expect(d.toISOString()).toBe("2026-09-21T19:18:11.000Z");
  });

  it("returns null for empty / unparseable input", () => {
    expect(zonedNaiveToUtc(null)).toBeNull();
    expect(zonedNaiveToUtc("")).toBeNull();
  });
});
