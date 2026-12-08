/**
 * @jest-environment node
 */
// getClientActivity: reviews, unanswered LSA messages, work done and the map grid link for one
// client. Agencies read only their own client, through tenantDb and the tenant store login; CLIENT
// users get the rating only; the team reads any client.
const mockAuth = jest.fn();
const mockPortalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => mockAuth(), portalAuth: () => mockPortalAuth() }));
jest.mock("@/lib/agencies/scope", () => ({ clientScopeWhere: jest.fn(() => ({})), getAgencyScope: jest.fn(async () => null) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN" })) },
    project: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => ({ id: "p1" })) },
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
  readLsaAwaitingReply: (...a: unknown[]) => readLsaAwaitingReply(...a),
  storeAccessFor: (c: unknown, o: { team: boolean }) => storeAccessFor(c, o),
  withStore: async (_s: unknown, fn: (q: unknown) => unknown) => fn({}),
}));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn(), writeSnapshot: jest.fn() }));
const readLsaAwaitingReply = jest.fn<Promise<unknown>, unknown[]>(async () => [{ leadId: "L1", name: "Sam", message: "Hi", at: "2026-12-07T00:00:00.000Z" }]);
const REVIEWS = { total: 3, average: 4.3, inPeriod: 1, periodAverage: 5, awaiting: 1, awaitingRecent: [{ reviewer: "Dana", stars: 2, comment: null, at: "x" }] };
const clientReviews = jest.fn<Promise<unknown>, unknown[]>(async () => REVIEWS);
const clientWorkDone = jest.fn<Promise<unknown>, unknown[]>(async () => ({ tasks: [], taskCount: 1, blogPosts: [], photosPublished: 0, seoFixesDone: 0, reviewReplies: 0 }));
jest.mock("@/lib/project-analytics/activity", () => ({
  clientReviews: (...a: unknown[]) => clientReviews(...a),
  clientWorkDone: (...a: unknown[]) => clientWorkDone(...a),
}));
const tenantDb = jest.fn((agencyId: string) => ({ tenant: agencyId }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));
const agencyHasMapGrids = jest.fn<Promise<boolean>, [string]>(async () => true);
jest.mock("@/lib/map-grids/feature", () => ({ agencyHasMapGrids: (id: string) => agencyHasMapGrids(id) }));
jest.mock("@/lib/portal/map-grids", () => ({ getPortalMapGrids: jest.fn(async () => []) }));
jest.mock("@/lib/map-grids/read", () => ({ listClientMapGrids: jest.fn(async () => []) }));

import { getClientActivity } from "@/actions/analytics";
import prisma from "@/lib/prisma";

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_READER_URL = "postgres://reader";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant";
  mockAuth.mockResolvedValue(null);
  mockPortalAuth.mockResolvedValue(null);
});

const asAgency = (agencyId: string) => mockPortalAuth.mockResolvedValue({ userId: "u", agencyId, agencyRole: "STAFF", preview: false });

it("agency B reads its own client through tenantDb and the tenant store login", async () => {
  asAgency("B");
  const a = await getClientActivity("b1", "30d");
  expect(tenantDb).toHaveBeenCalledWith("B");
  expect(clientReviews.mock.calls[0][0]).toEqual({ tenant: "B" });
  expect(clientWorkDone.mock.calls[0][0]).toEqual({ tenant: "B" });
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: false });
  expect(a.reviews?.awaitingRecent).toHaveLength(1);
  expect(a.lsaAwaiting).toHaveLength(1);
  expect(a.mapGridSetupHref).toBe("/portal/clients/b1?tab=results");
});

it("agency B can't read agency A's client", async () => {
  asAgency("B");
  await expect(getClientActivity("a1")).rejects.toThrow(/Forbidden/);
  expect(clientReviews).not.toHaveBeenCalled();
  expect(readLsaAwaitingReply).not.toHaveBeenCalled();
});

it("no map grid link when the agency doesn't have map grids", async () => {
  asAgency("A");
  agencyHasMapGrids.mockResolvedValueOnce(false);
  expect((await getClientActivity("a1")).mapGridSetupHref).toBeNull();
});

it("a client user gets the rating only: no replies waiting, messages, work or links", async () => {
  mockAuth.mockResolvedValue({ user: { id: "cu", role: "CLIENT" } });
  (prisma.user.findUnique as jest.Mock).mockResolvedValueOnce({ role: "CLIENT" });
  (prisma.project.findMany as jest.Mock).mockResolvedValueOnce([{ clientAccountId: "a1" }]);
  const a = await getClientActivity("a1");
  expect(a.reviews).toMatchObject({ total: 3, awaiting: 0, awaitingRecent: [] });
  expect(a.lsaAwaiting).toBeNull();
  expect(a.workDone).toBeNull();
  expect(a.mapGridSetupHref).toBeNull();
  expect(readLsaAwaitingReply).not.toHaveBeenCalled();
});

it("the team reads any client on the team login and links the client's project", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
  const a = await getClientActivity("a1");
  expect(tenantDb).not.toHaveBeenCalled();
  expect(clientReviews.mock.calls[0][0]).toBe(prisma);
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: true });
  expect(a.mapGridSetupHref).toBe("/projects/p1?tab=analytics");
});

it("one failing part leaves the others", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockAuth.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
  clientReviews.mockRejectedValueOnce(new Error("boom"));
  const a = await getClientActivity("a1");
  expect(a.reviews).toBeNull();
  expect(a.lsaAwaiting).toHaveLength(1);
});

it("signed-out users are refused", async () => {
  await expect(getClientActivity("a1")).rejects.toThrow();
  expect(clientReviews).not.toHaveBeenCalled();
});
