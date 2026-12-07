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
  analyticsKey: { a1: 11, a2: 12, a3: 13, b1: 21, d1: 41, d2: 42 }[id] ?? 99,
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
  // Agency D: d1 has CallRail only, d2 HighLevel + a Business Profile with no recent data.
  row("d1", "D", "ACTIVE", [src(401, "CALLRAIL", "cr-1")]),
  row("d2", "D", "ACTIVE", [src(402, "GHL", "loc-1"), src(403, "GOOGLE_GBP", "locations/1")]),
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
  D: { analyticsKey: 4, enabled: true },
};
jest.mock("@/lib/platform/agency-info", () => ({ getAgencyAnalytics: jest.fn(async (id: string) => AGENCIES[id] ?? null) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/analytics-store/db", () => ({
  withReader: jest.fn(),
  withTenantRead: jest.fn(async (_key: number, fn: (q: unknown) => unknown) => fn({})),
}));

const kpi = (current: number) => ({ current, prior: 1, deltaPct: null });
const readKpis = jest.fn(async () => ({
  spend: { ...kpi(50), fb: 0, google: 50, lsa: 0 },
  leads: { ...kpi(4), ghlForms: 0, lsa: 4 },
  calls: { ...kpi(0), available: process.env.OUTBOUND_MODE === "live" },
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
  type PortalAnalyticsHome,
  type PortalClientAnalytics,
} from "@/lib/portal/analytics";

function ready<T extends PortalAnalyticsHome | PortalClientAnalytics>(r: T | { state: "unavailable" } | null): T {
  expect(r).not.toBeNull();
  expect(r!.state).toBe("ready");
  return r as T;
}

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
  const home = ready(await getPortalAnalyticsHome("A", "7d"));
  expect(withTenantRead).toHaveBeenCalledWith(1, expect.any(Function));
  expect(withReader).not.toHaveBeenCalled();
  const clients = (readKpis.mock.calls[0] as unknown[])[1] as { id: string }[];
  expect(clients.map((c) => c.id)).toEqual(["a1", "a2"]);
  expect(home!.windowLabel).toBe("Last 7 days");
  expect(Object.keys(home!.headlines)).toEqual(["a1", "a2"]);
});

it("shows unconnected sources as null / not connected, never 0", async () => {
  const home = ready(await getPortalAnalyticsHome("A", "30d"));
  // a1: GSC + Ads (LSA); a2: nothing connected.
  expect(home!.headlines.a1).toMatchObject({ gscClicks: 9, spend: 50, leads: 4, sessions: null });
  expect(home!.headlines.a2).toMatchObject({ gscClicks: null, spend: null, leads: null, sessions: null });
  expect(home!.kpis.sessions).toBe("not_connected");
  expect(home!.kpis.gbpActions).toBe("not_connected");
  expect(home!.kpis.gscClicks).toEqual({ current: 9, prior: 1, deltaPct: null });
  expect(home!.kpis.calls).toBe("not_available");
});

it("client page: own client, including an archived one", async () => {
  const r = ready(await getPortalClientAnalytics("A", "a3", "mtd"));
  expect(r!.links.ga).toBe(true);
  expect(r!.links.gsc).toBe(false);
  expect(withTenantRead).toHaveBeenCalledWith(1, expect.any(Function));
});

it("client page summary skips the per-source reads", async () => {
  readClientSources.mockClear();
  const r = ready(await getPortalClientAnalytics("A", "a3", "mtd", { sections: false }));
  expect(readClientSources).not.toHaveBeenCalled();
  expect(r!.sections).toEqual({ gsc: null, ga: null, googleAds: null, lsa: null, gbp: null });
  expect(r!.links.ga).toBe(true);
});

it("HighLevel and CallRail: calls and leads read not available, never 0, even live", async () => {
  process.env.OUTBOUND_MODE = "live";
  const home = ready(await getPortalAnalyticsHome("D", "30d"));
  expect(home.headlines.d1.leads).toBeNull();
  expect(home.headlines.d2.leads).toBeNull();
  expect(home.kpis.calls).toBe("not_available");
  expect(home.kpis.leads).toBe("not_available");
  for (const id of ["d1", "d2"]) {
    const c = ready(await getPortalClientAnalytics("D", id, "30d"));
    expect(c.kpis.calls).toBe("not_available");
    expect(c.kpis.leads).toBe("not_available");
  }
});

it("the store readers never see HighLevel or CallRail sources (leads are LSA only)", async () => {
  process.env.OUTBOUND_MODE = "live";
  await getPortalAnalyticsHome("D", "30d");
  await getPortalClientAnalytics("D", "d2", "30d");
  const seen = [...readKpis.mock.calls, ...readClientRows.mock.calls, ...readClientSources.mock.calls].flatMap((call) => {
    const arg = (call as unknown[])[1] as { sources: { kind: string }[] } | { sources: { kind: string }[] }[];
    return (Array.isArray(arg) ? arg : [arg]).flatMap((c) => c.sources.map((s) => s.kind));
  });
  expect(seen).toContain("GOOGLE_GBP");
  expect(seen).not.toContain("GHL");
  expect(seen).not.toContain("CALLRAIL");
});

it("calls read not available even for an agency with only LSA", async () => {
  const a1 = ready(await getPortalClientAnalytics("A", "a1", "30d"));
  expect(a1.kpis.calls).toBe("not_available");
  expect(a1.kpis.leads).toEqual({ current: 4, prior: 1, deltaPct: null });
});

it("a connected Business Profile with no recent data says so", async () => {
  const d2 = ready(await getPortalClientAnalytics("D", "d2", "30d"));
  expect(d2.links.gbp).toBe(true);
  expect(d2.kpis.gbpActions).toBe("no_recent_data");
});

it("a store failure degrades to unavailable instead of throwing", async () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  (withTenantRead as jest.Mock).mockRejectedValueOnce(new Error("connect ECONNREFUSED")).mockRejectedValueOnce(new Error("timeout"));
  await expect(getPortalAnalyticsHome("A", "30d")).resolves.toEqual({ state: "unavailable" });
  await expect(getPortalClientAnalytics("A", "a1", "30d")).resolves.toEqual({ state: "unavailable" });
  spy.mockRestore();
});
