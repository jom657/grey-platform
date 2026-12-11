/**
 * @jest-environment node
 */
// getAiVisibility / refreshAiVisibility: two agencies (A has tool:ai-visibility, B doesn't), cross-agency
// refusal, CLIENT users read-only, a read-only team viewer can't refresh, reads never call a provider.
const mockAuth = jest.fn();
const mockPortalAuth = jest.fn();
const mockRole = jest.fn(() => "ADMIN");
const mockScope = jest.fn(async () => null as string | null);
jest.mock("@/lib/auth", () => ({ auth: () => mockAuth(), portalAuth: () => mockPortalAuth() }));
jest.mock("@/lib/agencies/scope", () => ({ clientScopeWhere: jest.fn(() => ({})), getAgencyScope: () => mockScope() }));

const BRAIN = { serviceList: ["Roof repair"], serviceAreas: ["Austin, TX"] };
const prismaRuns = jest.fn(async () => [] as unknown[]);
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: mockRole(), isActive: true })) },
    project: { findMany: jest.fn(async () => [{ clientAccountId: "a1" }]) },
    agency: { findMany: jest.fn(async () => []) },
    aiVisibilityRun: { findMany: () => prismaRuns() },
    clientAccount: { findUnique: jest.fn(async () => ({ brain: BRAIN, serviceArea: null, address: null })) },
  },
}));
const tenantRuns = jest.fn(async () => [] as unknown[]);
const tenantDb = jest.fn((_agencyId: string) => ({
  aiVisibilityRun: { findMany: () => tenantRuns() },
  clientAccount: { findUnique: async () => ({ brain: BRAIN, serviceArea: null, address: null }) },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

type C = { id: string; agencyId: string; businessName: string; website: string | null; sources: { kind: string }[] };
const CLIENTS: C[] = [
  { id: "a1", agencyId: "A", businessName: "A One", website: "https://a.com", sources: [] },
  { id: "b1", agencyId: "B", businessName: "B One", website: "https://b.com", sources: [] },
];
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: async (agencyId: string, opts: { clientId?: string } = {}) =>
    CLIENTS.filter((c) => c.agencyId === agencyId && (!opts.clientId || c.id === opts.clientId)),
  withoutHighLevel: (c: C) => c,
}));
jest.mock("@/lib/analytics-store/read", () => ({
  loadStoreClients: async (w: { id?: string }) => CLIENTS.filter((c) => !w?.id || c.id === w.id),
  loadStoreClientNames: jest.fn(async () => []),
  storeAccessFor: jest.fn(),
  withStore: jest.fn(),
}));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn(), writeSnapshot: jest.fn() }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => true }));
jest.mock("@/lib/ai-visibility/feature", () => ({ agencyHasAiVisibility: async (agencyId: string) => agencyId === "A" }));
const startRun = jest.fn(async () => ({ ok: true, runId: "r1" }));
const executeRun = jest.fn(async () => {});
jest.mock("@/lib/ai-visibility/runner", () => ({
  startAiVisibilityRun: (...a: unknown[]) => (startRun as (...x: unknown[]) => unknown)(...a),
  executeAiVisibilityRun: (...a: unknown[]) => (executeRun as (...x: unknown[]) => unknown)(...a),
}));
const askEngine = jest.fn();
jest.mock("@/lib/dataforseo/ai-answers", () => ({ askEngine: () => askEngine() }));

import { getAiVisibility, refreshAiVisibility } from "@/actions/analytics";

const results = {
  v: 1,
  brand: { names: ["a one"], domain: "a.com" },
  questions: [{ text: "What's the best roof repair company in Austin, TX?", service: "Roof repair", city: "Austin, TX", cells: [{ engine: "chatgpt", status: "ok", found: true, how: "name", snippet: "Call A One.", named: ["Rival Co"], sources: ["yelp.com"] }] }],
  engines: [{ engine: "chatgpt", answers: 1, found: 1 }],
};
const doneRun = { id: "r0", status: "DONE", trigger: "SCHEDULED", startedAt: new Date("2026-12-01T09:45:00Z"), answers: 1, found: 1, score: 1, results, costUsd: 0.004, error: null };

const asAgency = (agencyId: string) => {
  mockAuth.mockResolvedValue(null);
  mockPortalAuth.mockResolvedValue({ userId: "u-" + agencyId, agencyId, agencyRole: "STAFF", viewer: "agency", canWrite: true });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockRole.mockReturnValue("ADMIN");
  mockScope.mockResolvedValue(null);
  tenantRuns.mockResolvedValue([doneRun]);
  prismaRuns.mockResolvedValue([doneRun]);
});

it("agency A reads its own client through tenantDb, staff level (no cost, no raw error)", async () => {
  asAgency("A");
  const v = await getAiVisibility("a1");
  expect(tenantDb).toHaveBeenCalledWith("A");
  expect(prismaRuns).not.toHaveBeenCalled();
  expect(v.state).toBe("ok");
  expect(v.latest?.named).toEqual([{ name: "Rival Co", count: 1 }]);
  expect(v).not.toHaveProperty("costUsd");
  expect(askEngine).not.toHaveBeenCalled();
});

it("agency B can't read or refresh agency A's client", async () => {
  asAgency("B");
  await expect(getAiVisibility("a1")).rejects.toThrow("Forbidden");
  await expect(refreshAiVisibility("a1")).rejects.toThrow("Forbidden");
  expect(startRun).not.toHaveBeenCalled();
  expect(tenantRuns).not.toHaveBeenCalled();
});

it("an agency without the feature gets state off and can't start a check", async () => {
  asAgency("B");
  expect(await getAiVisibility("b1")).toMatchObject({ state: "off", latest: null });
  expect(tenantRuns).not.toHaveBeenCalled();
  // The feature check inside startAiVisibilityRun refuses; here the runner is mocked, so assert it's the one deciding.
  startRun.mockResolvedValueOnce({ ok: false, error: "AI visibility is turned off for this agency" } as never);
  expect(await refreshAiVisibility("b1")).toEqual({ ok: false, error: "AI visibility is turned off for this agency" });
  expect(executeRun).not.toHaveBeenCalled();
});

it("agency staff refresh their own client: run started with their user id, executed detached", async () => {
  asAgency("A");
  expect(await refreshAiVisibility("a1")).toEqual({ ok: true });
  expect(startRun).toHaveBeenCalledWith("a1", "u-A");
  expect(executeRun).toHaveBeenCalledWith("r1");
});

it("the team sees cost and the raw error", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin" } });
  prismaRuns.mockResolvedValue([{ ...doneRun, id: "f", status: "FAILED", startedAt: new Date("2026-12-05T00:00:00Z"), score: null, results: null, error: "DataForSEO 40100" }, doneRun]);
  const v = await getAiVisibility("a1");
  expect(v.costUsd).toBe(0.004);
  expect(v.error).toBe("DataForSEO 40100");
});

it("a CLIENT user gets the client view and can't refresh", async () => {
  mockAuth.mockResolvedValue({ user: { id: "c" } });
  mockRole.mockReturnValue("CLIENT");
  const v = await getAiVisibility("a1");
  expect(v.latest).not.toHaveProperty("named");
  expect(JSON.stringify(v)).not.toMatch(/Rival|yelp|Call A One|dataforseo/i);
  await expect(refreshAiVisibility("a1")).rejects.toThrow("Forbidden");
  expect(startRun).not.toHaveBeenCalled();
});

it("a read-only team viewer (MEMBER inside an agency) can't refresh", async () => {
  mockAuth.mockResolvedValue({ user: { id: "m" } });
  mockRole.mockReturnValue("MEMBER");
  mockScope.mockResolvedValue("A");
  await expect(refreshAiVisibility("a1")).rejects.toThrow();
  expect(startRun).not.toHaveBeenCalled();
});
