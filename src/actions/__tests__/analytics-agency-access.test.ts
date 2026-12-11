/**
 * @jest-environment node
 */
// The agency portal's analytics access: an AGENCY user (or a team viewer)
// reads only its own agency's clients, on the tenant login.
const mockAuth = jest.fn();
const mockPortalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => mockAuth(), portalAuth: () => mockPortalAuth() }));
jest.mock("@/lib/agencies/scope", () => ({ clientScopeWhere: jest.fn(() => ({})), getAgencyScope: jest.fn(async () => null) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN" })) },
    project: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []) },
  },
}));

type C = { id: string; agencyId: string; businessName: string; website: string | null; sources: { kind: string }[] };
const CLIENTS: C[] = [
  { id: "a1", agencyId: "A", businessName: "A One", website: null, sources: [{ kind: "GOOGLE_GSC" }, { kind: "GHL" }] },
  { id: "b1", agencyId: "B", businessName: "B One", website: null, sources: [{ kind: "GOOGLE_GSC" }, { kind: "GHL" }] },
  { id: "b2", agencyId: "B", businessName: "B Two", website: null, sources: [{ kind: "GOOGLE_GA" }] },
];
const mockLoadPortal = jest.fn(async (agencyId: string, opts: { clientId?: string; activeOnly?: boolean } = {}) =>
  CLIENTS.filter((c) => c.agencyId === agencyId && (!opts.clientId || c.id === opts.clientId))
);
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: (...a: [string, object?]) => mockLoadPortal(...a),
  withoutHighLevel: (c: C) => ({ ...c, sources: c.sources.filter((s) => s.kind !== "GHL" && s.kind !== "CALLRAIL") }),
}));

const readKpis: jest.Mock = jest.fn(async () => ({ leadsByDay: [] }));
const readClientRows: jest.Mock = jest.fn(async () => []);
const readDetailed: jest.Mock = jest.fn(async () => ({ scopeLabel: "x" }));
const readHealthInputs: jest.Mock = jest.fn(async () => []);
const loadStoreClients = jest.fn(async () => []);
const storeAccessFor = jest.fn((_c: unknown, o: { team: boolean }) => ({ kind: o.team ? "team" : "tenant" }));
jest.mock("@/lib/analytics-store/read", () => ({
  emptyDetailedAnalytics: jest.fn(() => ({})),
  loadStoreClientNames: jest.fn(async () => []),
  loadStoreClients: () => loadStoreClients(),
  platformLinks: jest.fn(() => ({})),
  readClientRows: (...a: unknown[]) => readClientRows(...a),
  readDetailed: (...a: unknown[]) => readDetailed(...a),
  readHealthInputs: (...a: unknown[]) => readHealthInputs(...a),
  readCoverage: async () => new Map(),
  readKpis: (...a: unknown[]) => readKpis(...a),
  readTopQueries: jest.fn(async () => []),
  storeAccessFor: (c: unknown, o: { team: boolean }) => storeAccessFor(c, o),
  withStore: async (_s: unknown, fn: (q: unknown) => unknown) => fn({}),
}));
const readSnapshot: jest.Mock = jest.fn(async () => ({ payload: { ok: true }, fetchedAt: new Date("2026-12-01T00:00:00Z") }));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: (...a: unknown[]) => readSnapshot(...a), writeSnapshot: jest.fn() }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => true }));
jest.mock("@/lib/ai-visibility/feature", () => ({ agencyHasAiVisibility: async () => false }));

import {
  getAgencySummary,
  getAnalyticsOverview,
  getBacklinks,
  getClientHealth,
  getDetailedOverview,
  getAiVisibility,
  getOverallAnalysis,
  getRankTracker,
  getSiteHealth,
  listAnalyticsClientsForPicker,
} from "@/actions/analytics";

const idsRead = (mock: jest.Mock) => (mock.mock.calls[0][1] as C[]).map((c) => c.id).sort();

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_READER_URL = "postgres://reader";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant";
  mockAuth.mockResolvedValue(null); // AGENCY users are signed out for team code
  mockPortalAuth.mockResolvedValue({ userId: "u", agencyId: "B", agencyRole: "STAFF", viewer: "agency", canWrite: true });
});

it("agency B's overview only includes B's clients, on the tenant login", async () => {
  await getAnalyticsOverview("30d");
  expect(idsRead(readKpis)).toEqual(["b1", "b2"]);
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: false });
  expect(loadStoreClients).not.toHaveBeenCalled();
  // Agencies see their own clients' HighLevel too (Jom, 2026-12-05).
  expect((readKpis.mock.calls[0][1] as C[]).flatMap((c) => c.sources.map((s) => s.kind))).toContain("GHL");
});

it("the agency comes from the portal login, never from arguments", async () => {
  mockPortalAuth.mockResolvedValue({ userId: "u", agencyId: "A", agencyRole: "OWNER", viewer: "agency", canWrite: true });
  await getAnalyticsOverview("30d", undefined, "b1");
  expect(idsRead(readKpis)).toEqual(["a1"]);
});

it("a clientId of another agency's client is ignored: B asking for A's client gets its overview", async () => {
  await getAnalyticsOverview("30d", undefined, "a1");
  expect(idsRead(readKpis)).toEqual(["b1", "b2"]);
  await getDetailedOverview("30d", undefined, "a1");
  expect(idsRead(readDetailed)).toEqual(["b1", "b2"]);
});

it("its own clientId narrows to that client", async () => {
  await getAnalyticsOverview("30d", undefined, "b2");
  expect(idsRead(readKpis)).toEqual(["b2"]);
});

it("detailed reads for the agency are the same as the team's (live sources included)", async () => {
  await getDetailedOverview("30d");
  expect(readDetailed.mock.calls[0][4]).toBeUndefined();
});

it("the picker lists only the agency's clients", async () => {
  expect((await listAnalyticsClientsForPicker()).map((c) => c.id).sort()).toEqual(["b1", "b2"]);
});

it("narrative and health score only the agency's own clients, on the tenant login, without project links", async () => {
  const prisma = jest.requireMock("@/lib/prisma").default;
  await getOverallAnalysis("30d");
  expect(idsRead(readHealthInputs)).toEqual(["b1", "b2"]);
  readHealthInputs.mockClear();
  await getClientHealth("30d");
  expect(idsRead(readHealthInputs)).toEqual(["b1", "b2"]);
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: false });
  expect(prisma.project.findMany).not.toHaveBeenCalled();
});

it("agency A's narrative never includes agency B's clients", async () => {
  mockPortalAuth.mockResolvedValue({ userId: "u", agencyId: "A", agencyRole: "OWNER", viewer: "agency", canWrite: true });
  await getClientHealth("30d", undefined, "b1");
  expect(idsRead(readHealthInputs)).toEqual(["a1"]);
});

it("getAgencySummary is refused", async () => {
  await expect(getAgencySummary("30d")).rejects.toThrow("Forbidden");
});

it("the on-demand panels (Site Health, AI visibility, Rank tracker, Backlinks) open for the agency's own client", async () => {
  await expect(getAiVisibility("b1")).resolves.toMatchObject({ state: "off" });
  await expect(getBacklinks("b1")).resolves.toBeDefined();
  expect(mockLoadPortal).toHaveBeenCalledWith("B", { clientId: "b1" });
});

it("the on-demand panels refuse another agency's client", async () => {
  await expect(getSiteHealth("a1")).rejects.toThrow("Forbidden");
  await expect(getAiVisibility("a1")).rejects.toThrow("Forbidden");
  await expect(getRankTracker("a1")).rejects.toThrow("Forbidden");
  await expect(getBacklinks("a1")).rejects.toThrow("Forbidden");
  expect(readSnapshot).not.toHaveBeenCalled();
});

it("a team session never reads through the agency branch, even with a portal team viewer (teamAgency is Task 5)", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin" } });
  mockPortalAuth.mockResolvedValue({ agencyId: "B", viewer: "team", userId: "admin", teamRole: "ADMIN", canWrite: true });
  await getAnalyticsOverview("30d");
  expect(mockPortalAuth).not.toHaveBeenCalled();
  expect(mockLoadPortal).not.toHaveBeenCalled();
  expect(loadStoreClients).toHaveBeenCalled();
});

it("a team ADMIN keeps the team login and the all-clients read", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin" } });
  mockPortalAuth.mockResolvedValue(null);
  await getAnalyticsOverview("30d");
  expect(mockLoadPortal).not.toHaveBeenCalled();
  expect(loadStoreClients).toHaveBeenCalled();
});

it("signed out entirely is refused", async () => {
  mockPortalAuth.mockResolvedValue(null);
  await expect(getAnalyticsOverview("30d")).rejects.toThrow("Unauthorized");
});
