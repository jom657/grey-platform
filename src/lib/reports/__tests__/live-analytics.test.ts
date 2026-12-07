/**
 * @jest-environment node
 */
// getClientLiveAnalytics: the client link's live Analytics view, read from the store like the
// agency's own one-client analytics (tenant login, no live API calls).
const NOW = new Date("2026-12-06T10:00:00Z");

jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));
const loadPortalStoreClients = jest.fn();
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: (...a: unknown[]) => loadPortalStoreClients(...a),
}));
const readKpis = jest.fn();
const readDetailed = jest.fn();
const highLevelAvailable = jest.fn();
const withStore = jest.fn(async (_s: unknown, fn: (q: unknown) => unknown) => fn({}));
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  readKpis: (...a: unknown[]) => readKpis(...a),
  readDetailed: (...a: unknown[]) => readDetailed(...a),
  highLevelAvailable: () => highLevelAvailable(),
  withStore: (s: unknown, fn: (q: unknown) => unknown) => withStore(s, fn),
}));
const readClientHighlights = jest.fn();
jest.mock("@/lib/reports/highlights", () => ({
  readClientHighlights: (...a: unknown[]) => readClientHighlights(...a),
}));

const readReportMapGrids = jest.fn();
jest.mock("@/lib/map-grids/report", () => ({
  readReportMapGrids: (...a: unknown[]) => readReportMapGrids(...a),
}));

import { getClientLiveAnalytics } from "@/lib/reports/live-analytics";
import { emptyDetailedAnalytics, type StoreClient } from "@/lib/analytics-store/read";

const src = (kind: string, sourceId: number) => ({ kind, sourceId, externalId: `x${sourceId}`, label: null }) as unknown as StoreClient["sources"][number];
const client = (kinds: string[]): StoreClient => ({
  id: "c1",
  clientKey: 7,
  agencyId: "A",
  agencyKey: 11,
  businessName: "Summit Roofing",
  website: null,
  status: "ACTIVE",
  lsaCustomerIds: [],
  sources: kinds.map((k, i) => src(k, i + 1)),
});

const detailedWithCalls = (total: number) => {
  const d = emptyDetailedAnalytics("Summit Roofing");
  return { ...d, ghlCalls: { ...d.ghlCalls, available: total > 0, summary: { ...d.ghlCalls.summary, total } } };
};

beforeEach(() => {
  jest.clearAllMocks();
  readKpis.mockResolvedValue({ leads: { current: 0, prior: 0 } });
  readDetailed.mockResolvedValue(detailedWithCalls(0));
  readClientHighlights.mockResolvedValue({ beforeAfter: null, rankings: null });
  highLevelAvailable.mockReturnValue(false);
  readReportMapGrids.mockResolvedValue([]);
});

const snap = { ranAt: "2026-12-01T00:00:00.000Z", ranks: [1, 2, null], avgRank: 8, top3: 2, solv: 0.5 };
const grid = (id: string, scanned: boolean) => ({ gridId: id, keywordsView: [{ keyword: "roofer", latest: scanned ? snap : null, before: null }] });

describe("map grids on the Analytics view", () => {
  it("adds Map Tracker last, with only the grids that have a scan, read for the agency and client (latest scan)", async () => {
    loadPortalStoreClients.mockResolvedValue([client(["GOOGLE_GSC"])]);
    readReportMapGrids.mockResolvedValue([grid("g1", true), grid("g2", false)]);
    const r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(readReportMapGrids).toHaveBeenCalledWith("A", "c1");
    expect(r?.sources).toEqual(["overview", "gsc", "map"]);
    expect(r?.mapGrids.map((g) => g.gridId)).toEqual(["g1"]);
  });

  it("no scanned grid: no Map Tracker tab", async () => {
    loadPortalStoreClients.mockResolvedValue([client(["GOOGLE_GSC"])]);
    readReportMapGrids.mockResolvedValue([grid("g2", false)]);
    const r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(r?.sources).toEqual(["overview", "gsc"]);
    expect(r?.mapGrids).toEqual([]);
  });

  it("a failed grid read leaves the map out, not the analytics", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    loadPortalStoreClients.mockResolvedValue([client(["GOOGLE_GSC"])]);
    readReportMapGrids.mockRejectedValue(new Error("db down"));
    const r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(r?.sources).toEqual(["overview", "gsc"]);
    expect(r?.mapGrids).toEqual([]);
  });
});

describe("getClientLiveAnalytics", () => {
  it("returns null for another agency's client", async () => {
    loadPortalStoreClients.mockResolvedValue([]);
    expect(await getClientLiveAnalytics("B", "c1", "30d", NOW)).toBeNull();
    expect(loadPortalStoreClients).toHaveBeenCalledWith("B", { clientId: "c1" });
    expect(readKpis).not.toHaveBeenCalled();
    expect(readDetailed).not.toHaveBeenCalled();
  });

  it("returns null when the store isn't set up here", async () => {
    loadPortalStoreClients.mockResolvedValue(null);
    expect(await getClientLiveAnalytics("A", "c1", "30d", NOW)).toBeNull();
  });

  it("passes live:false to readDetailed and reads on the agency's tenant login", async () => {
    loadPortalStoreClients.mockResolvedValue([client(["GOOGLE_GSC"])]);
    const r = await getClientLiveAnalytics("A", "c1", "7d", NOW);
    expect(r).not.toBeNull();
    expect(readDetailed).toHaveBeenCalledTimes(1);
    const [, clients, win, label, opts] = readDetailed.mock.calls[0];
    expect(opts).toEqual({ live: false });
    expect(label).toBe("Summit Roofing");
    expect(clients.map((c: StoreClient) => c.id)).toEqual(["c1"]);
    expect(win.days).toBe(7);
    for (const [access] of withStore.mock.calls) expect(access).toEqual({ kind: "tenant", agencyKey: 11 });
    expect(readClientHighlights.mock.calls[0][1]).toEqual({ kind: "tenant", agencyKey: 11 });
    expect(r?.windowLabel).toBe("Last 7 days");
  });

  it("lists calls only when ghlCalls has rows, and only ghl (which holds the calls) once HighLevel is available", async () => {
    loadPortalStoreClients.mockResolvedValue([client(["GOOGLE_GSC", "GOOGLE_GA", "GHL"])]);

    let r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(r?.sources).toEqual(["overview", "gsc", "ga"]);

    readDetailed.mockResolvedValue(detailedWithCalls(4));
    r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(r?.sources).toEqual(["overview", "gsc", "ga", "calls"]);

    highLevelAvailable.mockReturnValue(true);
    r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(r?.sources).toEqual(["overview", "gsc", "ga", "ghl"]);

    readDetailed.mockResolvedValue(detailedWithCalls(0));
    r = await getClientLiveAnalytics("A", "c1", "mtd", NOW);
    expect(r?.sources).toEqual(["overview", "gsc", "ga", "ghl"]);
    expect(r?.windowLabel).toBe("This month");
  });

  it("lists every connected source in tab order", async () => {
    loadPortalStoreClients.mockResolvedValue([client(["FACEBOOK_ADS", "GOOGLE_ADS", "GOOGLE_GBP", "GOOGLE_GA", "GOOGLE_GSC"])]);
    const r = await getClientLiveAnalytics("A", "c1", "30d", NOW);
    expect(r?.sources).toEqual(["overview", "gsc", "ga", "gbp", "google", "fb"]);
    expect(r?.links.fb).toBe(true);
  });

  it("a failed read answers null (no data yet), never throws", async () => {
    loadPortalStoreClients.mockResolvedValue([client(["GOOGLE_GSC"])]);
    readKpis.mockRejectedValue(new Error("store down"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await getClientLiveAnalytics("A", "c1", "30d", NOW)).toBeNull();
  });
});
