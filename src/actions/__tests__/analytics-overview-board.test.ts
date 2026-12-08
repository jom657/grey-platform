/**
 * @jest-environment node
 */
// getOverviewBoard: who gets a board and whose clients it holds. The store reads are mocked.
const mockAuth = jest.fn();
const mockPortalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => mockAuth(), portalAuth: () => mockPortalAuth() }));
jest.mock("@/lib/agencies/scope", () => ({ clientScopeWhere: jest.fn(() => ({})), getAgencyScope: jest.fn(async () => null) }));
const mockUserFind = jest.fn(async () => ({ role: "ADMIN" }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: () => mockUserFind() },
    project: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []) },
  },
}));

type C = { id: string; agencyId: string; businessName: string; website: string | null; sources: { kind: string }[] };
const CLIENTS: C[] = [
  { id: "a1", agencyId: "A", businessName: "A One", website: null, sources: [{ kind: "GOOGLE_GSC" }] },
  { id: "a2", agencyId: "A", businessName: "A Two", website: null, sources: [{ kind: "GOOGLE_GSC" }] },
  { id: "b1", agencyId: "B", businessName: "B One", website: null, sources: [{ kind: "GOOGLE_GSC" }] },
];
const mockLoadPortal = jest.fn(async (agencyId: string) => CLIENTS.filter((c) => c.agencyId === agencyId));
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: (agencyId: string) => mockLoadPortal(agencyId),
  withoutHighLevel: (c: C) => c,
}));

const loadStoreClients = jest.fn(async () => CLIENTS);
const withStoreSpy = jest.fn();
jest.mock("@/lib/analytics-store/read", () => ({
  emptyDetailedAnalytics: jest.fn(() => ({})),
  loadStoreClientNames: jest.fn(async () => []),
  loadStoreClients: () => loadStoreClients(),
  platformLinks: jest.fn(() => ({})),
  readClientRows: jest.fn(async (_q: unknown, clients: C[]) =>
    clients.map((c) => ({ clientId: c.id, businessName: c.businessName, leads: 1, spend: 0, gscClicks: 0, prior: null }))
  ),
  readHealthInputs: jest.fn(async () => []),
  readCoverage: jest.fn(async () => new Map()),
  readCampaigns: jest.fn(async () => []),
  readChannelTotals: jest.fn(async () => []),
  readAiTraffic: jest.fn(async () => ({ current: 0, prior: 0, bySource: [], byClient: [], clientsWithoutGa: 0 })),
  readDetailed: jest.fn(async () => ({})),
  readKpis: jest.fn(async () => ({})),
  readTopQueries: jest.fn(async () => []),
  storeAccessFor: (_c: unknown, o: { team: boolean }) => ({ kind: o.team ? "team" : "tenant" }),
  withStore: async (s: unknown, fn: (q: unknown) => unknown) => {
    withStoreSpy(s);
    return fn({});
  },
}));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn(), writeSnapshot: jest.fn() }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => true }));

import { getOverviewBoard } from "@/actions/analytics";

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_READER_URL = "postgres://reader";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant";
  mockAuth.mockResolvedValue(null);
  mockPortalAuth.mockResolvedValue({ userId: "u", agencyId: "A", agencyRole: "OWNER", viewer: "agency", canWrite: true });
});

it("CLIENT users get no board", async () => {
  mockAuth.mockResolvedValue({ user: { id: "c" } });
  mockPortalAuth.mockResolvedValue(null);
  mockUserFind.mockResolvedValueOnce({ role: "CLIENT" });
  const r = await getOverviewBoard("30d");
  expect(r.board).toBeNull();
  expect(withStoreSpy).not.toHaveBeenCalled();
});

it("an agency with no active clients gets no board", async () => {
  mockLoadPortal.mockResolvedValueOnce([]);
  const r = await getOverviewBoard("30d");
  expect(r.configured).toBe(true);
  expect(r.board).toBeNull();
  expect(withStoreSpy).not.toHaveBeenCalled();
});

it("an unconfigured store gives no board", async () => {
  delete process.env.ANALYTICS_TENANT_URL;
  const r = await getOverviewBoard("30d");
  expect(r).toMatchObject({ configured: false, board: null });
});

it("an agency's board holds only its own clients and no project ids", async () => {
  const r = await getOverviewBoard("30d");
  const ids = r.board!.clients.map((c) => c.clientId).sort();
  expect(ids).toEqual(["a1", "a2"]);
  expect(JSON.stringify(r)).not.toContain('"projectId"');
  expect(loadStoreClients).not.toHaveBeenCalled();
  expect(withStoreSpy).toHaveBeenCalledTimes(1);
  expect(withStoreSpy).toHaveBeenCalledWith({ kind: "tenant" });
});

it("the team sees every agency's clients", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin" } });
  mockPortalAuth.mockResolvedValue(null);
  const r = await getOverviewBoard("30d");
  expect(r.board!.clients.map((c) => c.clientId).sort()).toEqual(["a1", "a2", "b1"]);
  expect(withStoreSpy).toHaveBeenCalledWith({ kind: "team" });
  expect(mockLoadPortal).not.toHaveBeenCalled();
});
