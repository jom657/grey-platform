// Portal analytics: two agencies, clients only through tenantDb, reads only on
// the agency's tenant login, tool:analytics enforced, unconnected = null.
type Row = Record<string, unknown> & { id: string; agencyId: string; status: string };

const src = (analyticsKey: number, service: string, externalId: string) => ({
  analyticsKey,
  service,
  externalId,
  label: null,
  active: true,
  releasedAt: null,
});
const row = (id: string, agencyId: string, status: string, ids: ReturnType<typeof src>[], lsa: string | null = null): Row => ({
  id,
  analyticsKey: id === "a1" ? 11 : id === "a2" ? 12 : 21,
  agencyId,
  businessName: id.toUpperCase(),
  website: null,
  status,
  lsaCustomerId: lsa,
  dataSources: [{ service: "GOOGLE", ids }],
});
const ROWS: Row[] = [
  row("a1", "A", "ACTIVE", [src(101, "GOOGLE_GSC", "sc-domain:a1.test"), src(102, "GOOGLE_ADS", "111-222-3333")], "1112223333"),
  row("a2", "A", "ACTIVE", []),
  row("a3", "A", "CANCELLED", [src(103, "GOOGLE_GA", "properties/1")]),
  row("b1", "B", "ACTIVE", [src(201, "GOOGLE_GSC", "sc-domain:b1.test")]),
];

const tenantDb = jest.fn((agencyId: string) => ({
  clientAccount: {
    findMany: jest.fn(async ({ where }: { where: { id?: string; status?: string } }) =>
      ROWS.filter((r) => r.agencyId === agencyId && (!where.id || r.id === where.id) && (!where.status || r.status === where.status))
    ),
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

const AGENCIES: Record<string, { analyticsKey: number; enabled: boolean }> = {
  A: { analyticsKey: 1, enabled: true },
  B: { analyticsKey: 2, enabled: true },
  C: { analyticsKey: 3, enabled: false },
};
jest.mock("@/lib/platform/agency-info", () => ({ getAgencyAnalytics: jest.fn(async (id: string) => AGENCIES[id] ?? null) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/analytics-store/db", () => ({
  withReader: jest.fn(),
  withTenantRead: jest.fn(async (_key: number, fn: (q: unknown) => unknown) => fn({})),
}));

const kpi = (current: number) => ({ current, prior: 1, deltaPct: null });
const readKpis = jest.fn(async () => ({
  spend: { ...kpi(50), fb: 0, google: 50 },
  leads: { ...kpi(4), ghlForms: 0, lsa: 4 },
  calls: { ...kpi(0), available: false },
  sessions: kpi(0),
  gscClicks: kpi(9),
  gscImpressions: kpi(90),
  gbpActions: { ...kpi(0), hasData: false },
  leadsByDay: [],
}));
const readClientRows = jest.fn(async (_q: unknown, clients: { id: string; businessName: string }[]) =>
  clients.map((c) => ({ clientId: c.id, businessName: c.businessName, clientName: null, spend: 50, leads: 4, sessions: 0, gscClicks: 9 }))
);
const readClientSources = jest.fn(async () => ({ gsc: null, ga: null, googleAds: null, lsa: null, gbp: null }));
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  readKpis: (...a: unknown[]) => (readKpis as (...x: unknown[]) => unknown)(...a),
  readClientRows: (...a: unknown[]) => (readClientRows as (...x: unknown[]) => unknown)(...a),
  readClientSources: (...a: unknown[]) => (readClientSources as (...x: unknown[]) => unknown)(...a),
}));

import { withReader, withTenantRead } from "@/lib/analytics-store/db";
import {
  getPortalAnalyticsHome,
  getPortalClientAnalytics,
  loadPortalStoreClients,
  parsePortalWindow,
} from "@/lib/portal/analytics";

const OLD_ENV = { tenant: process.env.ANALYTICS_TENANT_URL, mode: process.env.OUTBOUND_MODE };
beforeEach(() => {
  jest.clearAllMocks();
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant@localhost/platform_test";
  // Before go-live: HighLevel isn't fetched.
  process.env.OUTBOUND_MODE = "off";
});
afterAll(() => {
  process.env.ANALYTICS_TENANT_URL = OLD_ENV.tenant;
  process.env.OUTBOUND_MODE = OLD_ENV.mode;
});

it("parses the window, defaulting to 30 days", () => {
  expect(parsePortalWindow("7d")).toBe("7d");
  expect(parsePortalWindow("mtd")).toBe("mtd");
  expect(parsePortalWindow("custom")).toBe("30d");
  expect(parsePortalWindow(undefined)).toBe("30d");
});

it("loads only the agency's own clients, with its analytics key", async () => {
  const a = await loadPortalStoreClients("A");
  expect(a!.map((c) => c.id)).toEqual(["a1", "a2", "a3"]);
  expect(a!.every((c) => c.agencyKey === 1)).toBe(true);
  const b = await loadPortalStoreClients("B");
  expect(b!.map((c) => c.id)).toEqual(["b1"]);
  expect(tenantDb).toHaveBeenCalledWith("B");
});

it("agency B can't read agency A's client by id", async () => {
  await expect(getPortalClientAnalytics("B", "a1", "30d")).resolves.toBeNull();
  expect(withTenantRead).not.toHaveBeenCalled();
  expect(readClientSources).not.toHaveBeenCalled();
});

it("returns nothing without tool:analytics, and reads nothing", async () => {
  await expect(getPortalAnalyticsHome("C", "30d")).resolves.toBeNull();
  await expect(loadPortalStoreClients("C")).resolves.toBeNull();
  expect(tenantDb).not.toHaveBeenCalled();
  expect(withTenantRead).not.toHaveBeenCalled();
});

it("returns nothing when the store isn't configured", async () => {
  delete process.env.ANALYTICS_TENANT_URL;
  await expect(getPortalAnalyticsHome("A", "30d")).resolves.toBeNull();
  expect(withTenantRead).not.toHaveBeenCalled();
});

it("home reads active clients on the agency's tenant login, never the reader", async () => {
  const home = await getPortalAnalyticsHome("A", "7d");
  expect(withTenantRead).toHaveBeenCalledWith(1, expect.any(Function));
  expect(withReader).not.toHaveBeenCalled();
  const clients = (readKpis.mock.calls[0] as unknown[])[1] as { id: string }[];
  expect(clients.map((c) => c.id)).toEqual(["a1", "a2"]);
  expect(home!.windowLabel).toBe("Last 7 days");
  expect(Object.keys(home!.headlines)).toEqual(["a1", "a2"]);
});

it("shows unconnected sources as null, never 0", async () => {
  const home = await getPortalAnalyticsHome("A", "30d");
  // a1: GSC + Ads (LSA); a2: nothing connected.
  expect(home!.headlines.a1).toMatchObject({ gscClicks: 9, spend: 50, leads: 4, sessions: null });
  expect(home!.headlines.a2).toMatchObject({ gscClicks: null, spend: null, leads: null, sessions: null });
  expect(home!.kpis.sessions).toBeNull();
  expect(home!.kpis.gbpActions).toBeNull();
  expect(home!.kpis.gscClicks).toEqual({ current: 9, prior: 1, deltaPct: null });
  expect(home!.kpis.calls).toBe("not_available");
});

it("client page: own client, including an archived one", async () => {
  const r = await getPortalClientAnalytics("A", "a3", "mtd");
  expect(r).not.toBeNull();
  expect(r!.links.ga).toBe(true);
  expect(r!.links.gsc).toBe(false);
  expect(withTenantRead).toHaveBeenCalledWith(1, expect.any(Function));
});
