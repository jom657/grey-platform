import { normalizeGoalFields, roadmapProgress } from "../goals";

describe("roadmapProgress", () => {
  it("places the client in a phase by whole months since the start", () => {
    expect(roadmapProgress("2026-10-20", "2026-12-05")).toEqual({ phase: 0, month: 2, monthOfPhase: 2, fill: 0.5 });
    expect(roadmapProgress("2026-10-20", "2026-10-20")).toEqual({ phase: 0, month: 1, monthOfPhase: 1, fill: 0 });
    expect(roadmapProgress("2026-12-20", "2026-12-05")).toEqual({ phase: 0, month: 1, monthOfPhase: 1, fill: 0 });
    expect(roadmapProgress("2026-06-05", "2026-10-05")).toEqual({ phase: 1, month: 5, monthOfPhase: 2, fill: expect.closeTo(1 / 3, 2) });
    expect(roadmapProgress("2026-01-15", "2026-12-05")).toEqual({ phase: 3, month: 11, monthOfPhase: 3, fill: 1 });
  });
});

describe("normalizeGoalFields", () => {
  it("trims, turns empty into null and keeps a real start date", () => {
    expect(normalizeGoalFields({ goal: "  Rank first  ", strategy: "", startedOn: "2026-10-20" })).toEqual({
      goal: "Rank first",
      strategy: null,
      roadmap90: null,
      roadmap3to6: null,
      roadmap7to9: null,
      roadmap12: null,
      startedOn: "2026-10-20",
    });
  });

  it("refuses values that are too long or not a real date", () => {
    expect(() => normalizeGoalFields({ goal: "x".repeat(201) })).toThrow("The goal can be at most 200 characters");
    expect(() => normalizeGoalFields({ strategy: "x".repeat(4001) })).toThrow("can be at most 4,000 characters");
    expect(() => normalizeGoalFields({ startedOn: "2026-02-30" })).toThrow("Pick a real start date");
  });
});
