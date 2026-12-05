jest.mock("@/lib/tenant/db", () => ({ tenantDb: jest.fn() }));
import { clientSetupSteps, pickClientTab, type ClientTab } from "../client-setup";

const base = { linkedIds: 2, reportDay: 5, links: [{ revokedAt: null, expired: false }], goal: "More calls", onboardingPct: null };
const all3: ClientTab[] = ["this-month", "results", "setup"];

describe("clientSetupSteps", () => {
  it("all done with no form is 4 done steps", () => {
    const s = clientSetupSteps(base);
    expect(s).toHaveLength(4);
    expect(s.every((x) => x.done)).toBe(true);
  });
  it("unlinked", () => {
    const s = clientSetupSteps({ ...base, linkedIds: 0 });
    expect(s[0]).toMatchObject({ done: false, label: "Link accounts" });
  });
  it("expired or revoked links do not count", () => {
    expect(clientSetupSteps({ ...base, links: [{ revokedAt: null, expired: true }] })[2].done).toBe(false);
    expect(clientSetupSteps({ ...base, links: [{ revokedAt: "2026-12-01", expired: false }] })[2].done).toBe(false);
  });
  it("report day ordinals", () => {
    expect(clientSetupSteps(base)[1].label).toBe("Report day: the 5th");
    expect(clientSetupSteps({ ...base, reportDay: 22 })[1].label).toBe("Report day: the 22nd");
  });
  it("blank goal is not done", () => {
    expect(clientSetupSteps({ ...base, goal: "  " })[3]).toMatchObject({ done: false, label: "Write the goal" });
  });
  it("onboarding step", () => {
    const a = clientSetupSteps({ ...base, onboardingPct: 60 });
    expect(a).toHaveLength(5);
    expect(a[4]).toMatchObject({ done: false, label: "Finish the onboarding form" });
    expect(clientSetupSteps({ ...base, onboardingPct: 100 })[4]).toMatchObject({ done: true, label: "Onboarding form done" });
  });
});

describe("pickClientTab", () => {
  const done = clientSetupSteps(base);
  const open = clientSetupSteps({ ...base, linkedIds: 0 });
  it("valid tab wins", () => expect(pickClientTab("results", done, all3)).toBe("results"));
  it("junk with open steps goes to setup", () => expect(pickClientTab("<script>", open, all3)).toBe("setup"));
  it("non-string with done steps goes to this month", () => expect(pickClientTab(["work"], done, all3)).toBe("this-month"));
  it("tab not offered falls back", () => expect(pickClientTab("results", done, ["this-month", "setup"])).toBe("this-month"));
});
