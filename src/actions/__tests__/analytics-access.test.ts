/**
 * @jest-environment node
 */
// A team member with an agency picked (the switcher) reads analytics as
// "teamAgency": that agency's clients only (tenant path), with the team's
// panels and store login. MEMBERs read but never start a costly live run.
const mockAuth = jest.fn();
const mockPortalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => mockAuth(), portalAuth: () => mockPortalAuth() }));
const mockScope = jest.fn(async (): Promise<string | null> => "B");
jest.mock("@/lib/agencies/scope", () => ({
  clientScopeWhere: jest.fn((s: string | null) => (s ? { agencyId: s } : {})),
  getAgencyScope: () => mockScope(),
}));
const mockRole = jest.fn(() => "MANAGER");
const mockActive = jest.fn(() => true);
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: mockRole(), isActive: mockActive() })) },
    project: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []) },
  },
}));

type C = {
  id: string;
  agencyId: string;
  agencyKey: string;
  clientKey: string;
  businessName: string;
  website: string | null;
  sources: { kind: string }[];
};
const CLIENTS: C[] = [
  { id: "a1", agencyId: "A", agencyKey: "ka", clientKey: "ca1", businessName: "A One", website: "https://a.test", sources: [] },
  { id: "b1", agencyId: "B", agencyKey: "kb", clientKey: "cb1", businessName: "B One", website: "https://b.test", sources: [] },
  { id: "b2", agencyId: "B", agencyKey: "kb", clientKey: "cb2", businessName: "B Two", website: null, sources: [] },
];
const mockLoadPortal = jest.fn(async (agencyId: string, opts: { clientId?: string; activeOnly?: boolean } = {}) =>
  CLIENTS.filter((c) => c.agencyId === agencyId && (!opts.clientId || c.id === opts.clientId))
);
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: (...a: [string, object?]) => mockLoadPortal(...a),
}));

const readKpis: jest.Mock = jest.fn(async () => ({ leadsByDay: [] }));
const readDetailed: jest.Mock = jest.fn(async () => ({ scopeLabel: "x" }));
const loadStoreClients = jest.fn(async () => CLIENTS);
const storeAccessFor = jest.fn((_c: unknown, o: { team: boolean }) => ({ kind: o.team ? "team" : "tenant" }));
jest.mock("@/lib/analytics-store/read", () => ({
  emptyDetailedAnalytics: jest.fn(() => ({})),
  loadStoreClientNames: jest.fn(async () => []),
  loadStoreClients: () => loadStoreClients(),
  platformLinks: jest.fn(() => ({})),
  readClientRows: jest.fn(async () => []),
  readDetailed: (...a: unknown[]) => readDetailed(...a),
  readHealthInputs: jest.fn(async () => []),
  readCoverage: async () => new Map(),
  readKpis: (...a: unknown[]) => readKpis(...a),
  readTopQueries: jest.fn(async () => []),
  storeAccessFor: (c: unknown, o: { team: boolean }) => storeAccessFor(c, o),
  withStore: async (_s: unknown, fn: (q: unknown) => unknown) => fn({}),
}));
const readSnapshot: jest.Mock = jest.fn(async () => ({ payload: { ok: true }, fetchedAt: new Date("2026-12-01T00:00:00Z") }));
const writeSnapshot: jest.Mock = jest.fn(async () => new Date("2026-12-08T00:00:00Z"));
jest.mock("@/lib/analytics-snapshots", () => ({
  readSnapshot: (...a: unknown[]) => readSnapshot(...a),
  writeSnapshot: (...a: unknown[]) => writeSnapshot(...a),
}));
jest.mock("@/lib/pagespeed/api", () => ({ isPageSpeedConfigured: () => true, fetchSiteHealth: jest.fn(async () => ({ score: 90 })) }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => true }));
jest.mock("@/lib/dataforseo/backlinks", () => ({ buildBacklinks: jest.fn(async () => ({ total: 1 })) }));
const getPortalMapGrids: jest.Mock = jest.fn(async () => []);
jest.mock("@/lib/portal/map-grids", () => ({ getPortalMapGrids: (...a: unknown[]) => getPortalMapGrids(...a) }));
const listClientMapGrids: jest.Mock = jest.fn(async () => []);
jest.mock("@/lib/map-grids/read", () => ({ listClientMapGrids: (...a: unknown[]) => listClientMapGrids(...a) }));
jest.mock("@/lib/map-grids/scans", () => ({ gridsWithScans: (g: unknown) => g ?? [] }));

import {
  getAgencySummary,
  getAnalyticsOverview,
  getBacklinks,
  getClientMapGrids,
  getDetailedOverview,
  getRankTracker,
  getSiteHealth,
  listAnalyticsClientsForPicker,
} from "@/actions/analytics";

const idsRead = (mock: jest.Mock) => (mock.mock.calls[0][1] as C[]).map((c) => c.id).sort();
const asTeam = (role: string, isActive = true) => {
  mockAuth.mockResolvedValue({ user: { id: "t" } });
  mockRole.mockReturnValue(role);
  mockActive.mockReturnValue(isActive);
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_READER_URL = "postgres://reader";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant";
  mockPortalAuth.mockResolvedValue(null);
  mockScope.mockResolvedValue("B");
  readSnapshot.mockResolvedValue({ payload: { ok: true }, fetchedAt: new Date("2026-12-01T00:00:00Z") });
  asTeam("MANAGER");
});

it("a scoped MANAGER reads only the picked agency's clients, through the tenant client list, on the team store", async () => {
  await getAnalyticsOverview("30d");
  expect(idsRead(readKpis)).toEqual(["b1", "b2"]);
  expect(mockLoadPortal).toHaveBeenCalledWith("B", { activeOnly: true });
  expect(loadStoreClients).not.toHaveBeenCalled();
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: true });
});

it("a scoped MEMBER reads too (read-only analytics)", async () => {
  asTeam("MEMBER");
  await getAnalyticsOverview("30d");
  expect(idsRead(readKpis)).toEqual(["b1", "b2"]);
  expect((await listAnalyticsClientsForPicker()).map((c) => c.id).sort()).toEqual(["b1", "b2"]);
});

it("an unscoped MEMBER stays Forbidden", async () => {
  asTeam("MEMBER");
  mockScope.mockResolvedValue(null);
  await expect(getAnalyticsOverview("30d")).rejects.toThrow("Forbidden");
});

it("an unscoped ADMIN keeps the all-clients team read", async () => {
  asTeam("ADMIN");
  mockScope.mockResolvedValue(null);
  await getAnalyticsOverview("30d");
  expect(mockLoadPortal).not.toHaveBeenCalled();
  expect(loadStoreClients).toHaveBeenCalled();
});

it("another agency's clientId falls back to the picked agency's overview", async () => {
  await getAnalyticsOverview("30d", undefined, "a1");
  expect(idsRead(readKpis)).toEqual(["b1", "b2"]);
  await getDetailedOverview("30d", undefined, "a1");
  expect(idsRead(readDetailed)).toEqual(["b1", "b2"]);
  expect(readDetailed.mock.calls[0][3]).toBe("All clients");
});

it("on-demand panels open for the picked agency's client and refuse another agency's", async () => {
  await expect(getSiteHealth("b1")).resolves.toMatchObject({ configured: true });
  await expect(getBacklinks("b1", { refresh: true })).resolves.toMatchObject({ configured: true });
  await expect(getSiteHealth("a1")).rejects.toThrow("Forbidden");
  await expect(getBacklinks("a1")).rejects.toThrow("Forbidden");
});

it("the on-demand panels also stay open for an agency user (unchanged)", async () => {
  mockAuth.mockResolvedValue(null);
  mockPortalAuth.mockResolvedValue({ userId: "u", agencyId: "B", agencyRole: "STAFF", viewer: "agency", canWrite: true });
  await expect(getSiteHealth("b1")).resolves.toMatchObject({ configured: true });
});

it("a MEMBER reads stored panels but never starts a live run", async () => {
  asTeam("MEMBER");
  await expect(getSiteHealth("b1")).resolves.toMatchObject({ configured: true, ok: true });
  await expect(getSiteHealth("b1", "mobile", { refresh: true })).rejects.toThrow("Only admins and managers can change this");
  readSnapshot.mockResolvedValue(null);
  await expect(getBacklinks("b1")).rejects.toThrow("Only admins and managers can change this");
  expect(writeSnapshot).not.toHaveBeenCalled();
});

it("a MEMBER with nothing to run gets the plain reason (no website), not the read-only refusal", async () => {
  asTeam("MEMBER");
  readSnapshot.mockResolvedValue(null);
  await expect(getSiteHealth("b2", "mobile", { refresh: true })).resolves.toEqual({ configured: false, reason: "no-website" });
  await expect(getBacklinks("b2", { refresh: true })).resolves.toEqual({ configured: false, reason: "no-website" });
  await expect(getRankTracker("b2", { refresh: true })).resolves.toEqual({ configured: false, reason: "no-website" });
  expect(writeSnapshot).not.toHaveBeenCalled();
});

it("a deactivated MANAGER with an agency picked is read-only: no live run", async () => {
  asTeam("MANAGER", false);
  await expect(getSiteHealth("b1")).resolves.toMatchObject({ configured: true, ok: true });
  await expect(getSiteHealth("b1", "mobile", { refresh: true })).rejects.toThrow("Only admins and managers can change this");
  expect(writeSnapshot).not.toHaveBeenCalled();
});

it("map grids: the team view (competitors, raw errors) scoped to the agency", async () => {
  await getClientMapGrids("b1");
  expect(getPortalMapGrids).toHaveBeenCalledWith("B", "b1", { rawErrors: true });
  expect(listClientMapGrids).not.toHaveBeenCalled();
  await expect(getClientMapGrids("a1")).rejects.toThrow("Forbidden");
});

it("getAgencySummary: a scoped MANAGER keeps it, a scoped MEMBER is refused", async () => {
  await expect(getAgencySummary("30d")).resolves.toBeDefined();
  asTeam("MEMBER");
  await expect(getAgencySummary("30d")).rejects.toThrow("Forbidden");
});
