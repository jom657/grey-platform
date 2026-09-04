import { parseFollowups, initialFollowupState, advanceFollowup } from "@/lib/lsa/followups";

const steps = [
  { delayMinutes: 5, template: "Just checking in!" },
  { delayMinutes: 60, template: "Still here to help." },
];

describe("parseFollowups", () => {
  it("keeps valid steps and drops malformed ones", () => {
    const r = parseFollowups([
      { delayMinutes: 5, template: "a" },
      { delayMinutes: "x", template: "b" },
      { template: "c" },
      { delayMinutes: 10, template: "d" },
    ]);
    expect(r).toEqual([
      { delayMinutes: 5, template: "a" },
      { delayMinutes: 10, template: "d" },
    ]);
  });
  it("returns [] for non-arrays", () => {
    expect(parseFollowups(null)).toEqual([]);
    expect(parseFollowups("nope")).toEqual([]);
  });
  it("drops NaN, Infinity, and empty-template steps while keeping a valid one", () => {
    const r = parseFollowups([
      { delayMinutes: NaN, template: "a" },
      { delayMinutes: Infinity, template: "b" },
      { delayMinutes: 5, template: "" },
      { delayMinutes: 15, template: "valid" },
    ]);
    expect(r).toEqual([{ delayMinutes: 15, template: "valid" }]);
  });
});

describe("initialFollowupState", () => {
  it("schedules the first follow-up", () => {
    const from = new Date("2026-09-05T10:00:00Z");
    const s = initialFollowupState(steps, from);
    expect(s.followupIndex).toBe(0);
    expect(s.sequenceComplete).toBe(false);
    expect(s.nextFollowupAt?.toISOString()).toBe("2026-09-05T10:05:00.000Z");
  });
  it("completes immediately with no steps", () => {
    const s = initialFollowupState([], new Date());
    expect(s.sequenceComplete).toBe(true);
    expect(s.nextFollowupAt).toBeNull();
  });
});

describe("advanceFollowup", () => {
  it("sends step 0 then schedules step 1", () => {
    const from = new Date("2026-09-05T10:05:00Z");
    const r = advanceFollowup(steps, 0, from);
    expect(r.templateToSend).toBe("Just checking in!");
    expect(r.followupIndex).toBe(1);
    expect(r.sequenceComplete).toBe(false);
    expect(r.nextFollowupAt?.toISOString()).toBe("2026-09-05T11:05:00.000Z");
  });
  it("sends the last step and completes", () => {
    const r = advanceFollowup(steps, 1, new Date("2026-09-05T11:05:00Z"));
    expect(r.templateToSend).toBe("Still here to help.");
    expect(r.followupIndex).toBe(2);
    expect(r.sequenceComplete).toBe(true);
    expect(r.nextFollowupAt).toBeNull();
  });
});
