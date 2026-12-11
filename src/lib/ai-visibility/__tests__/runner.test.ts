const mockPrisma = {
  clientAccount: { findUnique: jest.fn(), findMany: jest.fn() },
  aiVisibilityRun: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: jest.fn() }));
jest.mock("@/lib/dataforseo/ai-answers", () => ({ askEngine: jest.fn() }));

import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { executeAiVisibilityRun, runDueAiVisibility, startAiVisibilityRun, START_ERRORS } from "../runner";
import { isDue, isPaused, refreshAfter, type RunState } from "../run-state";

const now = new Date("2026-12-11T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const ON = { kind: "WHITE_LABEL", features: ["tool:ai-visibility"] };

function client(over: Record<string, unknown> = {}) {
  return {
    status: "ACTIVE",
    businessName: "Acme Roofing LLC",
    website: "https://acme.com",
    brain: { serviceList: ["Roof repair", "Gutters"], serviceAreas: ["Austin, TX"], competitorList: [{ name: "Bolt Roofing" }] },
    serviceArea: null,
    address: null,
    agency: ON,
    gbpLocationLinks: [],
    ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  (isDataForSeoConfigured as jest.Mock).mockReturnValue(true);
  mockPrisma.$queryRaw.mockResolvedValue([]);
  mockPrisma.$transaction.mockImplementation((cb: (tx: unknown) => unknown) => cb(mockPrisma));
  mockPrisma.clientAccount.findUnique.mockResolvedValue(client());
  mockPrisma.aiVisibilityRun.findMany.mockResolvedValue([]);
  mockPrisma.aiVisibilityRun.create.mockResolvedValue({ id: "r1" });
  mockPrisma.aiVisibilityRun.updateMany.mockResolvedValue({ count: 1 });
  mockPrisma.aiVisibilityRun.findUnique.mockResolvedValue({ status: "RUNNING", clientAccountId: "c1" });
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("run state", () => {
  const r = (status: RunState["status"], startedAt: Date, trigger: RunState["trigger"] = "SCHEDULED"): RunState => ({ status, trigger, startedAt });
  it("isDue: one check per calendar month, failures wait 3 days, two failures pause", () => {
    expect(isDue([], now)).toBe(true);
    expect(isDue([r("DONE", new Date("2026-12-01T09:45:00Z"))], now)).toBe(false);
    expect(isDue([r("DONE", new Date("2026-11-30T09:45:00Z"))], now)).toBe(true);
    expect(isDue([r("FAILED", hoursAgo(48))], now)).toBe(false);
    expect(isDue([r("FAILED", hoursAgo(80))], now)).toBe(true);
    const twoFailures = [r("FAILED", new Date("2026-12-01T09:45:00Z")), r("FAILED", new Date("2026-12-04T09:45:00Z"))];
    expect(isPaused(twoFailures, now)).toBe(true);
    expect(isDue(twoFailures, now)).toBe(false);
    expect(isPaused([...twoFailures, r("DONE", hoursAgo(1), "MANUAL")], now)).toBe(false);
    expect(isDue([r("RUNNING", hoursAgo(0.1))], now)).toBe(false);
  });
  it("refreshAfter: a DONE check under 24 h blocks, a FAILED one doesn't", () => {
    expect(refreshAfter([r("DONE", hoursAgo(2))], now)).toEqual(new Date(hoursAgo(2).getTime() + 86_400_000));
    expect(refreshAfter([r("FAILED", hoursAgo(2))], now)).toBeNull();
    expect(refreshAfter([r("DONE", hoursAgo(25))], now)).toBeNull();
  });
});

describe("startAiVisibilityRun", () => {
  it.each([
    ["not configured", () => (isDataForSeoConfigured as jest.Mock).mockReturnValue(false), START_ERRORS.notConfigured],
    ["inactive client", () => mockPrisma.clientAccount.findUnique.mockResolvedValue(client({ status: "CANCELLED" })), START_ERRORS.inactive],
    ["feature off", () => mockPrisma.clientAccount.findUnique.mockResolvedValue(client({ agency: { kind: "WHITE_LABEL", features: [] } })), START_ERRORS.featureOff],
    ["no services", () => mockPrisma.clientAccount.findUnique.mockResolvedValue(client({ brain: {} })), START_ERRORS.noServices],
    ["a fresh RUNNING check", () => mockPrisma.aiVisibilityRun.findMany.mockResolvedValue([{ id: "x", status: "RUNNING", trigger: "MANUAL", startedAt: hoursAgo(0.1) }]), START_ERRORS.running],
  ])("refuses: %s", async (_n, arrange, error) => {
    arrange();
    expect(await startAiVisibilityRun("c1", "u1", { now })).toEqual({ ok: false, error });
    expect(mockPrisma.aiVisibilityRun.create).not.toHaveBeenCalled();
  });

  it("Refresh is once a day; a FAILED check doesn't count", async () => {
    mockPrisma.aiVisibilityRun.findMany.mockResolvedValue([{ id: "x", status: "DONE", trigger: "SCHEDULED", startedAt: hoursAgo(3) }]);
    const res = await startAiVisibilityRun("c1", "u1", { now });
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/^You can refresh once a day; next after /) });
    mockPrisma.aiVisibilityRun.findMany.mockResolvedValue([{ id: "x", status: "FAILED", trigger: "MANUAL", startedAt: hoursAgo(3) }]);
    expect(await startAiVisibilityRun("c1", "u1", { now })).toEqual({ ok: true, runId: "r1" });
    expect(mockPrisma.aiVisibilityRun.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ trigger: "MANUAL", createdById: "u1" }) }));
  });

  it("a stale RUNNING check is failed and a new one starts", async () => {
    mockPrisma.aiVisibilityRun.findMany.mockResolvedValue([{ id: "old", status: "RUNNING", trigger: "SCHEDULED", startedAt: hoursAgo(1) }]);
    expect(await startAiVisibilityRun("c1", "u1", { now })).toEqual({ ok: true, runId: "r1" });
    expect(mockPrisma.aiVisibilityRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ["old"] }, status: "RUNNING" } }));
  });
});

describe("executeAiVisibilityRun", () => {
  const goodAnswer = { text: "Call Acme Roofing.", links: [{ url: "https://yelp.com/x", domain: "yelp.com", title: null }], entities: [], cost: 0.004 };
  const emptyAnswer = { text: "Try Bolt Roofing.", links: [], entities: [], cost: 0.004 };

  it("2 questions x 3 engines, one engine always failing: DONE over the 4 answers", async () => {
    const ask = jest.fn(async (engine: string, q: string) => {
      if (engine === "gemini") throw new Error("timeout");
      return q.includes("roof repair") ? goodAnswer : emptyAnswer;
    });
    await executeAiVisibilityRun("r1", { ask });
    expect(ask).toHaveBeenCalledTimes(8); // 4 ok + 2 failing calls retried once
    const data = mockPrisma.aiVisibilityRun.updateMany.mock.calls[0][0].data;
    expect(mockPrisma.aiVisibilityRun.updateMany.mock.calls[0][0].where).toEqual({ id: "r1", status: "RUNNING" });
    expect(data).toMatchObject({ status: "DONE", answers: 4, found: 2, score: 0.5, costUsd: 0.016 });
    expect(data.results.questions[0].cells.map((c: { status: string }) => c.status)).toEqual(["ok", "error", "ok"]);
    expect(data.results.questions[1].cells[0].named).toEqual(["Bolt Roofing"]);
    expect(data.results.engines).toEqual([
      { engine: "chatgpt", answers: 2, found: 1 },
      { engine: "gemini", answers: 0, found: 0 },
      { engine: "ai_mode", answers: 2, found: 1 },
    ]);
  });

  it("a call failing once then succeeding is retried", async () => {
    let first = true;
    const ask = jest.fn(async () => {
      if (first) {
        first = false;
        throw new Error("blip");
      }
      return goodAnswer;
    });
    await executeAiVisibilityRun("r1", { ask });
    expect(ask).toHaveBeenCalledTimes(7);
    expect(mockPrisma.aiVisibilityRun.updateMany.mock.calls[0][0].data).toMatchObject({ status: "DONE", answers: 6, found: 6 });
  });

  it("fewer than half answered: FAILED with the first error", async () => {
    const ask = jest.fn(async () => {
      throw new Error("DataForSEO 40100: auth");
    });
    await executeAiVisibilityRun("r1", { ask });
    expect(mockPrisma.aiVisibilityRun.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "RUNNING" },
      data: expect.objectContaining({ status: "FAILED", error: "DataForSEO 40100: auth" }),
    });
  });

  it("does nothing for a run that isn't RUNNING; fails when the feature was turned off", async () => {
    const ask = jest.fn();
    mockPrisma.aiVisibilityRun.findUnique.mockResolvedValue({ status: "DONE", clientAccountId: "c1" });
    await executeAiVisibilityRun("r1", { ask });
    expect(mockPrisma.aiVisibilityRun.updateMany).not.toHaveBeenCalled();
    mockPrisma.aiVisibilityRun.findUnique.mockResolvedValue({ status: "RUNNING", clientAccountId: "c1" });
    mockPrisma.clientAccount.findUnique.mockResolvedValue(client({ agency: { kind: "WHITE_LABEL", features: [] } }));
    await executeAiVisibilityRun("r1", { ask });
    expect(ask).not.toHaveBeenCalled();
    expect(mockPrisma.aiVisibilityRun.updateMany.mock.calls[0][0].data).toMatchObject({ status: "FAILED", error: START_ERRORS.featureOff });
  });
});

describe("runDueAiVisibility", () => {
  it("only feature agencies' ACTIVE clients, one at a time, one failure doesn't stop the rest", async () => {
    mockPrisma.clientAccount.findMany.mockResolvedValue([{ id: "c1" }, { id: "c2" }]);
    mockPrisma.$transaction.mockImplementationOnce(async () => {
      throw new Error("db blip");
    });
    mockPrisma.aiVisibilityRun.findUnique.mockImplementation(async (a: { select: { status: boolean; clientAccountId?: boolean } }) =>
      a.select.clientAccountId ? { status: "RUNNING", clientAccountId: "c2" } : { status: "DONE" },
    );
    const ask = jest.fn(async () => ({ text: "x", links: [], entities: [], cost: 0.004 }));
    expect(await runDueAiVisibility(now, { ask })).toEqual({ checked: 1, failed: 1 });
    expect(mockPrisma.clientAccount.findMany.mock.calls[0][0].where).toEqual({ status: "ACTIVE", agency: { features: { has: "tool:ai-visibility" } } });
  });
});
