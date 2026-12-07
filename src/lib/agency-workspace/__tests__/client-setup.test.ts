jest.mock("@/lib/tenant/db", () => ({ tenantDb: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
import { tenantDb } from "@/lib/tenant/db";
import { clientSetupSteps, countLinkedIds, loadClientLinkedAccounts, pickClientTab, type ClientTab } from "../client-setup";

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
  it("tasks tab wins when offered", () => expect(pickClientTab("tasks", done, ["this-month", "report", "tasks", "results", "setup"])).toBe("tasks"));
  it("tasks tab off falls back as before", () => {
    expect(pickClientTab("tasks", done, all3)).toBe("this-month");
    expect(pickClientTab("tasks", open, all3)).toBe("setup");
  });
  it("accepts report", () => {
    expect(pickClientTab("report", open, ["this-month", "report", "results", "setup"])).toBe("report");
    expect(pickClientTab("report", done, ["this-month", "report", "setup"])).toBe("report");
  });
});

describe("linked ids", () => {
  const id = (service: string, over: Partial<{ active: boolean; releasedAt: Date | null; externalId: string }> = {}) => ({
    analyticsKey: 1, service, externalId: "x", label: null, active: true, releasedAt: null, ...over,
  });
  const row = (ids: ReturnType<typeof id>[], lsaCustomerId: string | null = null) => ({
    id: "c1", analyticsKey: 1, agencyId: "agA", businessName: "A", website: null, status: "ACTIVE", lsaCustomerId,
    dataSources: [{ service: "any", ids }],
  });
  const findFirst = jest.fn();
  const count = jest.fn(async () => 0);
  beforeEach(() => {
    jest.clearAllMocks();
    (tenantDb as jest.Mock).mockReturnValue({ clientAccount: { findFirst }, clientDataSourceId: { count } });
  });

  it("countLinkedIds counts only active, unreleased ids of the card's sources, through the tenant client", async () => {
    await countLinkedIds("agA", "c1");
    expect(tenantDb).toHaveBeenCalledWith("agA");
    expect(count).toHaveBeenCalledWith({
      where: { active: true, releasedAt: null, service: { in: ["GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP", "FACEBOOK_ADS"] }, dataSource: { clientAccountId: "c1" } },
    });
  });

  it("a removed or released id is not linked", async () => {
    findFirst.mockResolvedValue(row([id("GOOGLE_GSC", { active: false }), id("GOOGLE_GA", { releasedAt: new Date() })]));
    const a = await loadClientLinkedAccounts("agA", "c1");
    expect(a.count).toBe(0);
    expect(a.links.gsc).toBe(false);
    expect(a.links.ga).toBe(false);
    expect(clientSetupSteps({ ...base, linkedIds: a.count })[0]).toMatchObject({ done: false, label: "Link accounts" });
  });

  it("active ids show as linked on the card and tick the checklist", async () => {
    findFirst.mockResolvedValue(row([id("GOOGLE_GSC"), id("GOOGLE_ADS", { externalId: "123-456" })], "1234-56"));
    const a = await loadClientLinkedAccounts("agA", "c1");
    expect(a.count).toBe(2);
    expect(a.links).toMatchObject({ gsc: true, googleAds: true, lsa: true, ga: false, gbp: false, fb: false });
    expect(clientSetupSteps({ ...base, linkedIds: a.count })[0].done).toBe(true);
  });

  it("HighLevel and CallRail alone don't tick Accounts linked (the card doesn't show them)", async () => {
    findFirst.mockResolvedValue(row([id("GHL"), id("CALLRAIL")]));
    expect((await loadClientLinkedAccounts("agA", "c1")).count).toBe(0);
  });

  it("another agency's client reads as nothing linked", async () => {
    findFirst.mockResolvedValue(null);
    const a = await loadClientLinkedAccounts("agB", "c1");
    expect(tenantDb).toHaveBeenCalledWith("agB");
    expect(a.count).toBe(0);
    expect(Object.values(a.links).some(Boolean)).toBe(false);
  });
});
