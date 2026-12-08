/**
 * @jest-environment node
 */
// getClientHighlights: one client's Before vs after + Keyword rankings. Agencies read only their
// own clients on the tenant login; the team reads any client on the team login.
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

import { getClientHighlights } from "@/actions/analytics";

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_READER_URL = "postgres://reader";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant";
  mockAuth.mockResolvedValue(null);
  mockPortalAuth.mockResolvedValue(null);
});

const asAgency = (agencyId: string) => mockPortalAuth.mockResolvedValue({ userId: "u", agencyId, agencyRole: "STAFF", viewer: "agency", canWrite: true });

it("agency B reads its own client on the tenant login", async () => {
  asAgency("B");
  await getClientHighlights("b1");
  const [client] = readClientHighlights.mock.calls[0] as unknown as [C];
  expect(client.id).toBe("b1");
  expect(client.sources.map((s) => s.kind)).toEqual(["GOOGLE_GSC", "GHL"]); // own HighLevel included (Jom, 2026-12-05)
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: false });
});

it("agency B can't read agency A's client", async () => {
  asAgency("B");
  await expect(getClientHighlights("a1")).rejects.toThrow(/Forbidden/);
  expect(readClientHighlights).not.toHaveBeenCalled();
});

it("an admin reads any client on the team login", async () => {
  mockAuth.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
  await getClientHighlights("a1");
  expect(storeAccessFor).toHaveBeenCalledWith(expect.anything(), { team: true });
  expect(readClientHighlights).toHaveBeenCalled();
});

it("signed-out users are refused", async () => {
  await expect(getClientHighlights("a1")).rejects.toThrow();
  expect(readClientHighlights).not.toHaveBeenCalled();
});
