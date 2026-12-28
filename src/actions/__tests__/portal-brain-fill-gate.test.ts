const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, agencyUserName: jest.fn().mockResolvedValue("Sam") }));
const findFirst = jest.fn();
const findMany = jest.fn();
const updateMany = jest.fn();
const tenant = { clientAccount: { findFirst, findMany, update: jest.fn(), updateMany } };
jest.mock("@/lib/tenant/db", () => ({ tenantDb: () => tenant }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const agencyFind = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => agencyFind(...a) } } }));

const capBlock = jest.fn();
const recordRun = jest.fn();
jest.mock("@/lib/agency-agents/usage", () => ({
  agentRunCapBlock: (...a: unknown[]) => capBlock(...a),
  recordAgentRun: (...a: unknown[]) => recordRun(...a),
}));

const draftFacts = jest.fn();
jest.mock("@/lib/clients/brain-fill", () => ({
  ...jest.requireActual("@/lib/clients/brain-fill"),
  draftBrainFromFacts: (...a: unknown[]) => draftFacts(...a),
}));

// The bulk fill drafts inside brain-fill, so mock the sidecar itself; draftFacts covers the single fill.
const runSidecarPrompt = jest.fn();
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: (...a: unknown[]) => runSidecarPrompt(...a) }));
const sidecarConfigured = jest.fn();
jest.mock("@/lib/agents/skills/sidecar-request", () => ({ sidecarConfigured: () => sidecarConfigured() }));

import { draftPortalClientBrainFromWebsite, fillPortalClientBrainsFromWebsite } from "../portal-brain";
import { FILL_NO_SIDECAR, FILL_NO_WEBSITE } from "@/lib/clients/brain-fill";

const CAP = "Your agency has used this month's agent runs.";
const OFF = "AI agents are off for this agency.";
const staff = (agencyId: string) => ({ viewer: "agency", userId: "u", agencyId, agencyRole: "STAFF", canWrite: true });
const team = (agencyId: string, teamRole: "ADMIN" | "MANAGER" | "MEMBER" = "ADMIN") => ({
  viewer: "team",
  userId: "t",
  agencyId,
  teamRole,
  canWrite: teamRole !== "MEMBER",
});
const agencies: Record<string, { kind: string; features: string[] }> = {
  A: { kind: "AGENCY", features: [] },
  B: { kind: "AGENCY", features: ["tool:agents"] },
  H: { kind: "HOUSE", features: [] },
};

const noWebsite = new Set<string>();

function row(id: string) {
  return {
    id,
    businessName: "Biz " + id,
    website: noWebsite.has(id) ? null : "https://x.test",
    serviceArea: null,
    brain: { version: 2, core: {}, extended: {}, marketing: {} },
    aiContext: null,
    updatedAt: new Date(0),
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  noWebsite.clear();
  sidecarConfigured.mockReturnValue(true);
  agencyFind.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(agencies[where.id] ?? null));
  capBlock.mockResolvedValue(null);
  recordRun.mockResolvedValue(undefined);
  findFirst.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(row(where.id)));
  findMany.mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve(where.id.in.map((id) => ({ id })))
  );
  updateMany.mockResolvedValue({ count: 1 });
  draftFacts.mockResolvedValue({ core: { businessSnapshot: "New text" } });
  runSidecarPrompt.mockResolvedValue(JSON.stringify({ serviceAreas: ["Austin"] }));
});

describe("portal Brain fills are gated and counted", () => {
  it("refuses a single fill without tool:agents before any sidecar call", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    expect(await draftPortalClientBrainFromWebsite("c1")).toEqual({ error: OFF });
    expect(draftFacts).not.toHaveBeenCalled();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(recordRun).not.toHaveBeenCalled();
  });

  it("refuses a bulk fill without tool:agents before any sidecar call", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    expect(await fillPortalClientBrainsFromWebsite(["c1"])).toEqual({ error: OFF });
    expect(draftFacts).not.toHaveBeenCalled();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
  });

  it("lets the house agency and an agency with the feature through, counting one run", async () => {
    for (const id of ["H", "B"]) {
      recordRun.mockClear();
      portalAuth.mockResolvedValue(staff(id));
      const r = await draftPortalClientBrainFromWebsite("c1");
      expect("draft" in r).toBe(true);
      expect(recordRun).toHaveBeenCalledTimes(1);
      expect(recordRun).toHaveBeenCalledWith(id, 0);
    }
  });

  it("refuses at the cap, single and bulk, without calling the sidecar", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    capBlock.mockResolvedValue(CAP);
    expect(await draftPortalClientBrainFromWebsite("c1")).toEqual({ error: CAP });
    expect(await fillPortalClientBrainsFromWebsite(["c1", "c2"])).toEqual({ error: CAP });
    expect(draftFacts).not.toHaveBeenCalled();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(recordRun).not.toHaveBeenCalled();
  });

  it("records one run per client in a bulk fill of 3", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    const r = await fillPortalClientBrainsFromWebsite(["c1", "c2", "c3"]);
    expect("filled" in r && r.filled).toEqual(["c1", "c2", "c3"]);
    expect(recordRun).toHaveBeenCalledTimes(3);
    expect(recordRun).toHaveBeenCalledWith("B", 0);
  });

  it("stops a bulk fill that reaches the cap partway and skips the rest", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    // Open for the up-front check and before client 2, closed before client 3.
    capBlock.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(CAP);
    const r = await fillPortalClientBrainsFromWebsite(["c1", "c2", "c3"]);
    expect("filled" in r && r.filled).toEqual(["c1", "c2"]);
    expect("skipped" in r && r.skipped).toEqual([{ id: "c3", reason: CAP }]);
    expect(recordRun).toHaveBeenCalledTimes(2);
  });

  it("a single fill without a website or without the sidecar is refused and counts no run", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    noWebsite.add("c1");
    expect(await draftPortalClientBrainFromWebsite("c1")).toEqual({ error: FILL_NO_WEBSITE });
    noWebsite.clear();
    sidecarConfigured.mockReturnValue(false);
    expect(await draftPortalClientBrainFromWebsite("c1")).toEqual({ error: FILL_NO_SIDECAR });
    expect(draftFacts).not.toHaveBeenCalled();
    expect(recordRun).not.toHaveBeenCalled();
  });

  it("a bulk fill counts no run for a client without a website", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    noWebsite.add("c2");
    const r = await fillPortalClientBrainsFromWebsite(["c1", "c2", "c3"]);
    expect("filled" in r && r.filled).toEqual(["c1", "c3"]);
    expect("skipped" in r && r.skipped).toEqual([{ id: "c2", reason: FILL_NO_WEBSITE }]);
    expect(recordRun).toHaveBeenCalledTimes(2);
  });

  it("a bulk fill without the sidecar counts no run", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    sidecarConfigured.mockReturnValue(false);
    const r = await fillPortalClientBrainsFromWebsite(["c1", "c2"]);
    expect("skipped" in r && r.skipped).toEqual([
      { id: "c1", reason: FILL_NO_SIDECAR },
      { id: "c2", reason: FILL_NO_SIDECAR },
    ]);
    expect(runSidecarPrompt).not.toHaveBeenCalled();
    expect(recordRun).not.toHaveBeenCalled();
  });
});

describe("our team's fills use nothing of the agency's", () => {
  const usageOf = (call: unknown[]) => (call[0] as { usage: unknown }).usage;

  // A has the switch off, B has it on.
  it.each(["A", "B"])("agency %s: a fill runs at the cap too, is not counted and has its own usage source", async (id) => {
    capBlock.mockResolvedValue(CAP);
    for (const role of ["ADMIN", "MANAGER"] as const) {
      draftFacts.mockClear();
      runSidecarPrompt.mockClear();
      portalAuth.mockResolvedValue(team(id, role));
      expect(await draftPortalClientBrainFromWebsite("c1")).toEqual({ draft: { core: { businessSnapshot: "New text" } } });
      expect(draftFacts.mock.calls[0][1]).toEqual({ source: "brain-fill-team", clientAccountId: "c1", agencyId: id });
      expect(await fillPortalClientBrainsFromWebsite(["c1", "c2"])).toEqual({ filled: ["c1", "c2"], skipped: [] });
      expect(runSidecarPrompt.mock.calls.map(usageOf)).toEqual([
        { source: "brain-fill-team", clientAccountId: "c1" },
        { source: "brain-fill-team", clientAccountId: "c2" },
      ]);
    }
    expect(recordRun).not.toHaveBeenCalled();
  });

  it("the agency itself is still refused for the switch and the cap, and its fills keep their source", async () => {
    capBlock.mockResolvedValue(CAP);
    for (const [id, error] of [["A", OFF], ["B", CAP]]) {
      portalAuth.mockResolvedValue(staff(id));
      expect(await draftPortalClientBrainFromWebsite("c1")).toEqual({ error });
      expect(await fillPortalClientBrainsFromWebsite(["c1"])).toEqual({ error });
    }
    capBlock.mockResolvedValue(null);
    expect(await draftPortalClientBrainFromWebsite("c1")).toHaveProperty("draft");
    expect(draftFacts.mock.calls[0][1]).toEqual({ clientAccountId: "c1", agencyId: "B" });
    await fillPortalClientBrainsFromWebsite(["c1"]);
    expect(usageOf(runSidecarPrompt.mock.calls[0])).toEqual({ source: "brain-fill", clientAccountId: "c1" });
    expect(recordRun).toHaveBeenCalledTimes(2);
  });

  it("a MEMBER can't fill", async () => {
    portalAuth.mockResolvedValue(team("B", "MEMBER"));
    expect(await draftPortalClientBrainFromWebsite("c1")).toHaveProperty("error");
    expect(await fillPortalClientBrainsFromWebsite(["c1"])).toHaveProperty("error");
    expect(draftFacts).not.toHaveBeenCalled();
    expect(runSidecarPrompt).not.toHaveBeenCalled();
  });
});
