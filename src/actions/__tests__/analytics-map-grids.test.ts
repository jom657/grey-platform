/**
 * @jest-environment node
 */
// getClientMapGrids: the Analytics page Overview summary and Map Tracker tab. Agencies read only
// their own clients (tenantDb); the team gets competitors; CLIENT users get the client view.
const mockAuth = jest.fn();
const mockRole = jest.fn(() => "ADMIN");
const mockClientIds = jest.fn(async () => [] as { clientAccountId: string }[]);
const mockPortalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => mockAuth(), portalAuth: () => mockPortalAuth() }));
jest.mock("@/lib/agencies/scope", () => ({ clientScopeWhere: jest.fn(() => ({})), getAgencyScope: jest.fn(async () => null) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: mockRole() })) },
    project: { findMany: () => mockClientIds() },
    agency: { findMany: jest.fn(async () => []) },
  },
}));

type C = { id: string; agencyId: string; agencyKey: number; businessName: string; website: string | null; sources: { kind: string }[] };
const CLIENTS: C[] = [
  { id: "a1", agencyId: "A", agencyKey: 1, businessName: "A One", website: null, sources: [{ kind: "GOOGLE_GSC" }, { kind: "GHL" }] },
  { id: "b1", agencyId: "B", agencyKey: 2, businessName: "B One", website: null, sources: [{ kind: "GOOGLE_GSC" }, { kind: "GHL" }] },
];
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: async (agencyId: string, opts: { clientId?: string } = {}) =>
    CLIENTS.filter((c) => c.agencyId === agencyId && (!opts.clientId || c.id === opts.clientId)),
  withoutHighLevel: (c: C) => ({ ...c, sources: c.sources.filter((s) => s.kind !== "GHL" && s.kind !== "CALLRAIL") }),
}));

const loadStoreClients = jest.fn(async (where: { id?: string }) => CLIENTS.filter((c) => !where?.id || c.id === where.id));
const storeAccessFor = jest.fn((_c: unknown, o: { team: boolean }) => ({ kind: o.team ? "team" : "tenant" }));
jest.mock("@/lib/analytics-store/read", () => ({
  emptyDetailedAnalytics: jest.fn(() => ({})),
  loadStoreClientNames: jest.fn(async () => []),
  loadStoreClients: (w: { id?: string }) => loadStoreClients(w),
  platformLinks: jest.fn(() => ({})),
  readClientRows: jest.fn(async () => []),
  readDetailed: jest.fn(async () => ({})),
  readHealthInputs: jest.fn(async () => []),
  readKpis: jest.fn(async () => ({ leadsByDay: [] })),
  readTopQueries: jest.fn(async () => []),
  storeAccessFor: (c: unknown, o: { team: boolean }) => storeAccessFor(c, o),
  withStore: async (_s: unknown, fn: (q: unknown) => unknown) => fn({}),
}));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn(), writeSnapshot: jest.fn() }));
const readClientHighlights = jest.fn(async () => ({ beforeAfter: null, rankings: null }));
jest.mock("@/lib/reports/highlights", () => ({ readClientHighlights: (...a: unknown[]) => (readClientHighlights as (...x: unknown[]) => unknown)(...a) }));



const getPortalMapGrids = jest.fn();
jest.mock("@/lib/portal/map-grids", () => ({ getPortalMapGrids: (...a: unknown[]) => getPortalMapGrids(...a) }));
const listClientMapGrids = jest.fn();
jest.mock("@/lib/map-grids/read", () => ({ listClientMapGrids: (...a: unknown[]) => listClientMapGrids(...a) }));

import { getClientMapGrids } from "@/actions/analytics";

const snap = { ranAt: "2026-12-01T00:00:00.000Z", ranks: [1, 2, null], avgRank: 8, top3: 2, solv: 0.5 };
const grid = (id: string, scanned = true) => ({
  gridId: id, label: "Main", businessName: "X", address: null, placeId: "p", cid: "c", centerLat: 1, centerLng: 2,
  gridSize: 3, radiusMiles: 3, keywords: ["roofer"], active: true, nextRunAt: "2027-01-01T00:00:00.000Z", running: false,
  lastError: "DataForSEO 40200", canRunNow: true, runNowBlockedReason: null, costPerScanUsd: 0.018, points: [],
  keywordsView: [{ keyword: "roofer", latest: scanned ? snap : null, before: null }],
  competitors: [{ title: "Rival", rating: 4, reviews: 9, avgRank: 3, beatsInTop3: 4 }],
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_READER_URL = "postgres://reader";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant";
  mockAuth.mockResolvedValue(null);
  mockPortalAuth.mockResolvedValue(null);
  mockRole.mockReturnValue("ADMIN");
});

const asAgency = (agencyId: string) => mockPortalAuth.mockResolvedValue({ userId: "u", agencyId, agencyRole: "STAFF", viewer: "agency", canWrite: true });

it("agency B reads its own client's grids through the portal reader, scanned grids only", async () => {
  asAgency("B");
  getPortalMapGrids.mockResolvedValue([grid("g1"), grid("g2", false)]);
  const r = await getClientMapGrids("b1");
  expect(getPortalMapGrids).toHaveBeenCalledWith("B", "b1");
  expect(r.map((g) => g.gridId)).toEqual(["g1"]);
  expect(listClientMapGrids).not.toHaveBeenCalled();
});

it("agency B can't read agency A's client", async () => {
  asAgency("B");
  await expect(getClientMapGrids("a1")).rejects.toThrow(/Forbidden/);
  expect(getPortalMapGrids).not.toHaveBeenCalled();
  expect(listClientMapGrids).not.toHaveBeenCalled();
});

it("the team gets competitors", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin" } });
  listClientMapGrids.mockResolvedValue([grid("g1")]);
  const [g] = await getClientMapGrids("a1");
  expect(listClientMapGrids).toHaveBeenCalledWith("a1", { includeCompetitors: true });
  expect(g.competitors).toHaveLength(1);
});

it("CLIENT users get the client view: no competitors, errors, cost, ids or schedule", async () => {
  mockAuth.mockResolvedValue({ user: { id: "client-user" } });
  mockRole.mockReturnValue("CLIENT");
  mockClientIds.mockResolvedValue([{ clientAccountId: "a1" }]);
  listClientMapGrids.mockResolvedValue([grid("g1")]);
  const [g] = await getClientMapGrids("a1");
  expect(listClientMapGrids).toHaveBeenCalledWith("a1", { includeCompetitors: false });
  expect(g.competitors).toBeNull();
  expect(g.lastError).toBeNull();
  expect(g.nextRunAt).toBeNull();
  expect(g.placeId).toBeNull();
});

it("signed-out users are refused", async () => {
  await expect(getClientMapGrids("a1")).rejects.toThrow();
  expect(listClientMapGrids).not.toHaveBeenCalled();
});
