import { stageLabel, stageSteps } from "../stages";

describe("stageLabel", () => {
  it("says where a build is in the ten stages", () => {
    expect(stageLabel("intake")).toBe("Intake (1 of 10)");
    expect(stageLabel("homepage")).toBe("Homepage (4 of 10)");
    expect(stageLabel("launch")).toBe("Launch (10 of 10)");
    expect(stageLabel("complete")).toBe("Complete");
  });

  it("has no stage yet when there is none, or one it doesn't know", () => {
    expect(stageLabel(null)).toBe("No stage yet");
    expect(stageLabel("toString")).toBe("No stage yet");
  });
});

describe("stageSteps", () => {
  const states = (stage: string | null) => stageSteps(stage).map((s) => s.state);

  it("lists the ten stages in order with their labels", () => {
    expect(stageSteps(null).map((s) => s.label)).toEqual([
      "Intake", "Brief", "Direction", "Homepage", "Motion", "Template", "Page plan", "All pages", "Quality check", "Launch",
    ]);
  });

  it("marks what is done, the current one and what is still to come", () => {
    expect(states("homepage")).toEqual(["done", "done", "done", "current", ...Array(6).fill("next")]);
    expect(states("complete")).toEqual(Array(10).fill("done"));
    expect(states(null)).toEqual(Array(10).fill("next"));
    expect(states("unknown")).toEqual(Array(10).fill("next"));
  });
});
