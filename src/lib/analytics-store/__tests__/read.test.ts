// Analytics store reader (Task C6a): the Analytics pages read the analytics_api
// views, keyed on ClientAccount, for every client the same way (Magnet's and a
// grey-account agency's). Unit tests with a fake query surface; the RLS path is
// covered against a real database by read.integration.test.ts.

jest.mock("@/lib/analytics-store/db", () => ({
  withReader: jest.fn(),
  withTenantRead: jest.fn(),
}));
jest.mock("@/lib/bing/api", () => ({
  ...jest.requireActual("@/lib/bing/api"),
  isBingConfigured: jest.fn(() => false),
  fetchBingRankAndTraffic: jest.fn(async () => []),
}));
jest.mock("@/lib/crm/opportunities", () => ({ buildOpportunitiesSection: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { withReader, withTenantRead } from "@/lib/analytics-store/db";
import {
  loadStoreClients,
  platformLinks,
  readAiTraffic,
  readClientRows,
  readCoverage,
  readLoadedThrough,
  coverageSlackDays,
  readDetailed,
  readChannelTotals,
  readCampaigns,
  readHealthInputs,
  readKpis,
  readSearchHistory,
  storeAccessFor,
  withStore,
  type StoreClient,
} from "@/lib/analytics-store/read";
import { buildClientHealth } from "@/lib/analytics/health-score";
import { clearBingCache, findStaleSources } from "@/lib/analytics-store/read";
import * as bing from "@/lib/bing/api";
import { buildOpportunitiesSection } from "@/lib/crm/opportunities";
import type { WindowRange } from "@/lib/analytics/types";

const findMany = prisma.clientAccount.findMany as unknown as jest.Mock;

const WIN: WindowRange = {
  currentStart: "2026-11-01",
  currentEnd: "2026-11-08",
  priorStart: "2026-10-25",
  priorEnd: "2026-11-01",
  days: 7,
};

/** Magnet Marketing's own client: connects its own sources like any agency. */
const magnetClient: StoreClient = {
  id: "ca_magnet_1",
  clientKey: 11,
  agencyId: "agency_magnet",
  agencyKey: 1,
  businessName: "Acme Plumbing",
  website: "https://acmeplumbing.example",
  status: "ACTIVE",
  lsaCustomerIds: [],
  sources: [
    { sourceId: 101, kind: "GOOGLE_GSC", externalId: "sc-domain:acmeplumbing.example", label: null },
    { sourceId: 102, kind: "FACEBOOK_ADS", externalId: "act_1", label: "Acme FB" },
    { sourceId: 103, kind: "GHL", externalId: "loc_1", label: null },
  ],
};

/** A white-label agency's client on the grey account: GSC + Google Ads only. */
const greyClient: StoreClient = {
  id: "ca_grey_1",
  clientKey: 22,
  agencyId: "agency_grey",
  agencyKey: 2,
  businessName: "Bright Dental",
  website: "https://brightdental.example",
  status: "ACTIVE",
  lsaCustomerIds: [],
  sources: [
    { sourceId: 201, kind: "GOOGLE_GSC", externalId: "https://brightdental.example/", label: null },
    { sourceId: 202, kind: "GOOGLE_ADS", externalId: "1234567890", label: "Bright Ads" },
  ],
};

/** greyClient plus a second Ads account; the first (202) is its LSA account. */
const greyWithLsa: StoreClient = {
  ...greyClient,
  lsaCustomerIds: ["123-456-7890"],
  sources: [...greyClient.sources, { sourceId: 203, kind: "GOOGLE_ADS", externalId: "9998887776", label: "Bright Search" }],
};

/** The fake ignores the WHERE clause, so keep only rows whose source is in the statement's scope ($2). */
const inScope = (params: unknown[], rs: Record<string, unknown>[]) => rs.filter((r) => (params[1] as number[]).includes(r.source_id as number));

const bareClient: StoreClient = { ...greyClient, id: "ca_bare", clientKey: 33, sources: [] };

type Call = { sql: string; params: unknown[] };

/** A fake query surface: `handler` returns rows per statement; every call is recorded. */
function fakeQ(handler: (sql: string, params: unknown[]) => Record<string, unknown>[] = () => []) {
  const calls: Call[] = [];
  return {
    calls,
    q: {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return { rows: handler(sql, params) };
      }),
    } as never,
  };
}

/** A per-source totals row in the shape windowTotals reads (c_<col> current, p_<col> prior). */
function totalsRow(sourceId: number, cur: Record<string, number>, pri: Record<string, number> = {}) {
  const row: Record<string, unknown> = { source_id: sourceId };
  for (const [k, v] of Object.entries(cur)) row[`c_${k}`] = v;
  for (const [k, v] of Object.entries(pri)) row[`p_${k}`] = v;
  return row;
}

const isTotals = (sql: string, view: string) => sql.includes(`analytics_api.${view} `) && /GROUP BY source_id/.test(sql);

function expectOnlyApiViews(calls: Call[]) {
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) {
    expect(c.sql).toMatch(/analytics_api\./);
    expect(c.sql).not.toMatch(/analytics_(fact|agg|dim|meta)\./);
    expect(c.sql).not.toMatch(/magnet|gsc_by_date|ga_key_metrics|fb_ads\b/i);
    // Every statement is scoped to the requested clients' keys and sources.
    expect(c.sql).toMatch(/client_key = ANY\(\$1::int\[\]\)/);
    expect(c.sql).toMatch(/source_id = ANY\(\$2::int\[\]\)/);
  }
}

beforeEach(() => jest.clearAllMocks());

describe("withStore / storeAccessFor", () => {
  it("team reads use the reader login; agency-reachable reads use the tenant login for the client's agency", async () => {
    (withReader as jest.Mock).mockImplementation((fn) => fn("READER"));
    (withTenantRead as jest.Mock).mockImplementation((key, fn) => fn(`TENANT:${key}`));
    await expect(withStore({ kind: "team" }, async (q) => q)).resolves.toBe("READER");
    await expect(withStore({ kind: "tenant", agencyKey: 2 }, async (q) => q)).resolves.toBe("TENANT:2");
    expect(withTenantRead).toHaveBeenCalledWith(2, expect.any(Function));
  });

  it("a client user reads through the tenant path of their client's agency, never the reader", () => {
    expect(storeAccessFor([greyClient], { team: false })).toEqual({ kind: "tenant", agencyKey: 2 });
    expect(storeAccessFor([magnetClient], { team: false })).toEqual({ kind: "tenant", agencyKey: 1 });
    expect(storeAccessFor([magnetClient, greyClient], { team: true })).toEqual({ kind: "team" });
  });

  it("refuses a tenant read that spans two agencies", () => {
    expect(() => storeAccessFor([magnetClient, greyClient], { team: false })).toThrow(/one agency/);
  });
});

describe("loadStoreClients", () => {
  it("keys on ClientAccount, enforces tool:analytics, and keeps only active, unreleased sources", async () => {
    findMany.mockResolvedValue([
      {
        id: "ca_grey_1",
        analyticsKey: 22,
        agencyId: "agency_grey",
        businessName: "Bright Dental",
        website: null,
        status: "ACTIVE",
        lsaCustomerId: "111, 222",
        agency: { analyticsKey: 2 },
        dataSources: [
          {
            service: "GOOGLE_GSC",
            ids: [
              { analyticsKey: 201, service: "GOOGLE_GSC", externalId: "https://b.example/", label: null, active: true, releasedAt: null },
              { analyticsKey: 209, service: "GOOGLE_GSC", externalId: "old~released~x", label: null, active: true, releasedAt: new Date() },
              { analyticsKey: 210, service: "GOOGLE_GSC", externalId: "off", label: null, active: false, releasedAt: null },
            ],
          },
        ],
      },
    ]);
    const out = await loadStoreClients({ agencyId: "agency_grey" });
    const where = findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain("tool:analytics");
    expect(JSON.stringify(where)).toContain("agency_grey");
    expect(JSON.stringify(where)).not.toContain("magnetClientId");
    expect(out).toEqual([
      {
        id: "ca_grey_1",
        clientKey: 22,
        agencyId: "agency_grey",
        agencyKey: 2,
        businessName: "Bright Dental",
        website: null,
        status: "ACTIVE",
        lsaCustomerIds: ["111", "222"],
        sources: [{ sourceId: 201, kind: "GOOGLE_GSC", externalId: "https://b.example/", label: null }],
      },
    ]);
  });
});

describe("platformLinks", () => {
  it("a source the client hasn't connected is not connected", () => {
    expect(platformLinks(greyClient)).toMatchObject({
      gsc: true,
      googleAds: true,
      fb: false,
      ga: false,
      gbp: false,
      ghl: false,
      lsa: false,
    });
    expect(platformLinks(magnetClient)).toMatchObject({ gsc: true, fb: true, ghl: true, googleAds: false });
    expect(Object.values(platformLinks(bareClient)).some(Boolean)).toBe(false);
  });

  it("LSA counts as connected when an Ads source is one of the client's LSA customers", () => {
    expect(platformLinks({ ...greyClient, lsaCustomerIds: ["1234567890"] }).lsa).toBe(true);
  });
});

describe("readKpis", () => {
  it("reads every client from the store the same way, through analytics_api views only", async () => {
    const { q, calls } = fakeQ((sql, params) => {
      if (isTotals(sql, "fb_day")) return [totalsRow(102, { cost_micros: 12_500_000 }, { cost_micros: 10_000_000 })];
      if (isTotals(sql, "ads_day")) return inScope(params, [totalsRow(203, { cost_micros: 7_500_000 }, { cost_micros: 0 })]);
      if (isTotals(sql, "forms_day")) return [totalsRow(103, { submissions: 4 }, { submissions: 2 })];
      if (isTotals(sql, "lsa_day")) return [totalsRow(202, { leads: 3 }, { leads: 1 })];
      if (isTotals(sql, "gsc_day"))
        return [
          totalsRow(101, { clicks: 10, impressions: 100 }, { clicks: 5, impressions: 50 }),
          totalsRow(201, { clicks: 20, impressions: 400 }, { clicks: 20, impressions: 300 }),
        ];
      return [];
    });
    const k = await readKpis(q, [magnetClient, greyWithLsa], WIN);
    expect(k.spend).toMatchObject({ current: 20, prior: 10, fb: 12.5, google: 7.5, lsa: 0, deltaPct: 100 });
    expect(k.leads).toMatchObject({ current: 7, prior: 3, ghlForms: 4, lsa: 3 });
    expect(k.gscClicks).toMatchObject({ current: 30, prior: 25 });
    expect(k.gscImpressions).toMatchObject({ current: 500, prior: 350 });
    expect(k.leadsByDay).toHaveLength(7);
    expectOnlyApiViews(calls);
    // Both agencies' client keys are in scope; no GA / GBP source → no query.
    expect(calls.some((c) => (c.params[0] as number[]).includes(11) && (c.params[0] as number[]).includes(22))).toBe(true);
    expect(calls.some((c) => /analytics_api\.(ga_day|gbp_metric_day)/.test(c.sql))).toBe(false);
  });

  it("ad spend KPI is the sum of the three channel lines", async () => {
    const { q } = fakeQ((sql, params) => {
      if (isTotals(sql, "fb_day")) return [totalsRow(102, { cost_micros: 500_000_000 }, { cost_micros: 400_000_000 })];
      // The LSA account's Local Services campaigns are the same money as lsa_day: subtracted from its ads_day.
      if (isTotals(sql, "ads_day"))
        return inScope(params, [
          totalsRow(203, { cost_micros: 1_000_000_000 }, { cost_micros: 800_000_000 }),
          totalsRow(202, { cost_micros: 200_000_000 }, { cost_micros: 100_000_000 }),
        ]);
      if (isTotals(sql, "ads_campaign_day")) return inScope(params, [totalsRow(202, { cost_micros: 200_000_000 }, { cost_micros: 100_000_000 })]);
      if (isTotals(sql, "lsa_day")) return [totalsRow(202, { leads: 5, cost_micros: 200_000_000 }, { leads: 4, cost_micros: 100_000_000 })];
      return [];
    });
    const clients = [magnetClient, greyWithLsa];
    const k = await readKpis(q, clients, WIN);
    expect(k.spend).toMatchObject({ current: 1700, prior: 1300, fb: 500, google: 1000, lsa: 200 });
    const ch = await readChannelTotals(q, clients, WIN);
    expect(ch.reduce((n, c) => n + c.spend, 0)).toBe(1700);
    expect(ch.reduce((n, c) => n + c.spendPrior, 0)).toBe(1300);
  });

  it("an LSA account that also runs Search campaigns keeps that spend (parity 2026-12-12: 942 vs 4,519)", async () => {
    // One Ads account, listed as the client's LSA customer, running Search and Local Services.
    const lsaAndSearch: StoreClient = { ...greyClient, lsaCustomerIds: ["1234567890"] };
    const { q, calls } = fakeQ((sql, params) => {
      if (isTotals(sql, "ads_day")) return inScope(params, [totalsRow(202, { cost_micros: 4_519_220_000, conversions: 20 }, { cost_micros: 3_000_000_000, conversions: 10 })]);
      if (isTotals(sql, "ads_campaign_day")) return inScope(params, [totalsRow(202, { cost_micros: 942_240_000, conversions: 6 }, { cost_micros: 500_000_000, conversions: 2 })]);
      if (isTotals(sql, "lsa_day")) return [totalsRow(202, { leads: 14, cost_micros: 942_240_000 }, { leads: 12, cost_micros: 500_000_000 })];
      return [];
    });
    const k = await readKpis(q, [lsaAndSearch], WIN);
    expect(k.spend.current).toBeCloseTo(4519.22, 2);
    expect(k.spend.google).toBeCloseTo(3576.98, 2);
    expect(k.spend.lsa).toBeCloseTo(942.24, 2);
    expect(k.spend.prior).toBeCloseTo(3000, 2);
    // Only the LSA account's Local Services campaigns are subtracted.
    const local = calls.find((c) => isTotals(c.sql, "ads_campaign_day"));
    expect(local?.sql).toMatch(/campaign_type = 'LOCAL_SERVICES'/);
    expect(local?.params[1]).toEqual([202]);

    const ch = await readChannelTotals(q, [lsaAndSearch], WIN);
    expect(ch.find((c) => c.channel === "google-ads")).toMatchObject({ results: 14, resultsPrior: 8 });
    expect(ch.reduce((n, c) => n + c.spend, 0)).toBeCloseTo(4519.22, 2);

    const [row] = await readClientRows(q, [lsaAndSearch], WIN);
    expect(row.spend).toBeCloseTo(4519.22, 2);
  });

  it("an LSA account's subtraction never goes below zero", async () => {
    const lsaOnly: StoreClient = { ...greyClient, lsaCustomerIds: ["1234567890"] };
    const { q } = fakeQ((sql, params) => {
      if (isTotals(sql, "ads_day")) return inScope(params, [totalsRow(202, { cost_micros: 100_000_000 })]);
      if (isTotals(sql, "ads_campaign_day")) return inScope(params, [totalsRow(202, { cost_micros: 120_000_000 })]);
      if (isTotals(sql, "lsa_day")) return [totalsRow(202, { leads: 1, cost_micros: 120_000_000 })];
      return [];
    });
    const k = await readKpis(q, [lsaOnly], WIN);
    expect(k.spend).toMatchObject({ google: 0, lsa: 120, current: 120 });
  });

  it("a client with nothing connected runs no query and reads zero", async () => {
    const { q, calls } = fakeQ();
    const k = await readKpis(q, [bareClient], WIN);
    expect(calls).toHaveLength(0);
    expect(k.spend.current).toBe(0);
    expect(k.gbpActions.hasData).toBe(false);
  });
});

describe("readClientRows", () => {
  it("attributes each source's totals to its own ClientAccount", async () => {
    const { q } = fakeQ((sql) => {
      if (isTotals(sql, "fb_day")) return [totalsRow(102, { cost_micros: 1_000_000 })];
      if (isTotals(sql, "ads_day")) return [totalsRow(202, { cost_micros: 3_000_000 })];
      if (isTotals(sql, "gsc_day")) return [totalsRow(101, { clicks: 7 }), totalsRow(201, { clicks: 9 })];
      return [];
    });
    const rows = await readClientRows(q, [magnetClient, greyClient], WIN);
    expect(rows).toEqual([
      expect.objectContaining({ clientId: "ca_magnet_1", spend: 1, gscClicks: 7 }),
      expect.objectContaining({ clientId: "ca_grey_1", spend: 3, gscClicks: 9 }),
    ]);
  });
});

describe("readClientRows prior values", () => {
  it("client rows carry prior values", async () => {
    const { q } = fakeQ((sql) => {
      if (isTotals(sql, "gsc_day")) return [totalsRow(101, { clicks: 7 }, { clicks: 4 })];
      if (isTotals(sql, "forms_day")) return [totalsRow(103, { submissions: 5 }, { submissions: 2 })];
      if (isTotals(sql, "fb_day")) return [totalsRow(102, { cost_micros: 6_000_000 }, { cost_micros: 3_000_000 })];
      return [];
    });
    const [row] = await readClientRows(q, [magnetClient], WIN);
    expect(row.prior).toEqual({ spend: 3, leads: 2, sessions: 0, gscClicks: 4 });
    expect(row).toMatchObject({ spend: 6, leads: 5, gscClicks: 7 });
  });
});

describe("readChannelTotals", () => {
  it("facebook results fall back to conversions", async () => {
    const { q } = fakeQ((sql) => {
      if (isTotals(sql, "fb_day"))
        return [totalsRow(102, { cost_micros: 2_000_000, leads: 0, conversions: 7 }, { cost_micros: 1_000_000, leads: 0, conversions: 3 })];
      return [];
    });
    const ch = await readChannelTotals(q, [magnetClient], WIN);
    expect(ch).toEqual([{ channel: "facebook-ads", spend: 2, spendPrior: 1, results: 7, resultsPrior: 3 }]);
  });

  it("only channels with a source in view appear", async () => {
    const { q } = fakeQ();
    expect(await readChannelTotals(q, [bareClient], WIN)).toEqual([]);
  });
});

describe("readAiTraffic", () => {
  const gaClient: StoreClient = {
    ...greyClient,
    sources: [...greyClient.sources, { sourceId: 204, kind: "GOOGLE_GA", externalId: "properties/1", label: null }],
  };

  it("AI traffic totals, top sources and top clients", async () => {
    const { q, calls } = fakeQ((sql) => {
      if (isTotals(sql, "ga_source_medium_day")) return [totalsRow(204, { sessions: 40 }, { sessions: 10 })];
      if (sql.includes("split_part"))
        return [
          { k: "chatgpt.com", c_sessions: 30, p_sessions: 6, p__n: 3 },
          { k: "perplexity", c_sessions: 10, p_sessions: 4, p__n: 3 },
        ];
      return [];
    });
    const r = await readAiTraffic(q, [gaClient, magnetClient], WIN);
    expect(r.current).toBe(40);
    expect(r.prior).toBe(10);
    expect(r.bySource[0]).toEqual({ source: "chatgpt.com", sessions: 30 });
    expect(r.byClient).toEqual([{ clientId: "ca_grey_1", businessName: "Bright Dental", sessions: 40 }]);
    expect(r.clientsWithoutGa).toBe(1);
    expectOnlyApiViews(calls);
  });

  it("no GA anywhere: nothing queried, every client counted as without GA", async () => {
    const { q, calls } = fakeQ();
    const r = await readAiTraffic(q, [magnetClient, greyClient], WIN);
    expect(r).toEqual({ current: 0, prior: 0, bySource: [], byClient: [], clientsWithoutGa: 2 });
    expect(calls).toHaveLength(0);
  });
});

describe("readCampaigns", () => {
  const adsRow = (over: Record<string, unknown> = {}) => ({
    k: "202:c1",
    t_name: null,
    t_source: 202,
    t_external: "c1",
    c_spend: 900,
    p_spend: 600,
    c_conversions: 9,
    p_conversions: 6,
    p__n: 7,
    ...over,
  });
  const fbRow = (over: Record<string, unknown> = {}) => ({
    k: "102:f1",
    t_name: "Spring promo",
    t_source: 102,
    t_external: "f1",
    c_spend: 1200,
    p_spend: 1000,
    c_leads: 0,
    p_leads: 0,
    c_conversions: 4,
    p_conversions: 2,
    p__n: 7,
    ...over,
  });

  it("campaigns from both channels, merged by spend, with their client", async () => {
    const { q } = fakeQ((sql) => {
      if (sql.includes("analytics_api.ads_campaign_day")) return [adsRow()];
      if (sql.includes("analytics_api.fb_campaign_day")) return [fbRow()];
      return [];
    });
    const out = await readCampaigns(q, [magnetClient, greyClient], WIN);
    expect(out.map((r) => r.channel)).toEqual(["facebook-ads", "google-ads"]);
    expect(out[0]).toMatchObject({
      key: "facebook-ads:102:f1",
      clientId: "ca_magnet_1",
      businessName: "Acme Plumbing",
      name: "Spring promo",
      spend: 1200,
      results: 4,
      spendPrior: 1000,
      resultsPrior: 2,
    });
    expect(out[1]).toMatchObject({ key: "google-ads:202:c1", clientId: "ca_grey_1", name: null, spend: 900, results: 9 });
  });

  it("facebook results are leads when either window has leads", async () => {
    const { q } = fakeQ((sql) => (sql.includes("fb_campaign_day") ? [fbRow({ c_leads: 0, p_leads: 3, c_conversions: 4 })] : []));
    const [r] = await readCampaigns(q, [magnetClient], WIN);
    expect(r.results).toBe(0);
    expect(r.resultsPrior).toBe(3);
  });

  it("no prior rows → null prior", async () => {
    const { q } = fakeQ((sql) => (sql.includes("ads_campaign_day") ? [adsRow({ p__n: 0, p_spend: 0, p_conversions: 0 })] : []));
    const [r] = await readCampaigns(q, [greyClient], WIN);
    expect(r.spendPrior).toBeNull();
    expect(r.resultsPrior).toBeNull();
  });

  it("an LSA account's Search campaigns are listed, its Local Services campaigns are not; unknown sources dropped; limit applies", async () => {
    const { q, calls } = fakeQ((sql) =>
      sql.includes("ads_campaign_day") ? [adsRow({ t_source: 999, k: "999:x", t_external: "x" }), adsRow({ c_spend: 5, t_source: 203, k: "203:c1" })] : []
    );
    const out = await readCampaigns(q, [greyWithLsa], WIN, 1);
    expect(out).toHaveLength(1);
    expect(out[0].spend).toBe(5);
    const adsCall = calls.find((c) => c.sql.includes("ads_campaign_day"))!;
    expect(adsCall.params[1]).toEqual([202, 203]);
    // Local Services campaigns are left out only for the LSA account (202): lsa_day holds that money.
    expect(adsCall.sql).toMatch(/campaign_type = 'LOCAL_SERVICES' AND source_id = ANY\(\$\d+::int\[\]\)/);
    expect(adsCall.params.at(-1)).toEqual([202]);
    expect(adsCall.sql).toMatch(/LIMIT 1\b/);
  });

  it("nothing connected runs no query", async () => {
    const { q, calls } = fakeQ();
    expect(await readCampaigns(q, [bareClient], WIN)).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("health score on the store", () => {
  it("skips sources a client hasn't connected", async () => {
    const { q } = fakeQ((sql) => {
      if (isTotals(sql, "gsc_day"))
        return [totalsRow(201, { clicks: 200, impressions: 4000, position_x_impr: 20000 }, { clicks: 100, impressions: 2000, position_x_impr: 12000 })];
      if (isTotals(sql, "ads_day"))
        return [totalsRow(202, { conversions: 10, interactions: 500, clicks: 400, phone_calls: 2 }, { conversions: 10, interactions: 500, clicks: 400, phone_calls: 2 })];
      return [];
    });
    const inputs = await readHealthInputs(q, [greyClient], WIN);
    expect(inputs[0].present).toEqual({ gsc: true, ga: false, ads: true, lsa: false, gbp: false });
    const health = buildClientHealth(
      inputs.map((i) => ({ ...i, projectId: null, projectName: null })),
      "Last 7 days"
    );
    const row = health.rows[0];
    expect(row.clientId).toBe("ca_grey_1");
    // Traffic is GSC clicks only (GA absent, not scored as a 0 → 0 drop).
    expect(row.subScores.traffic).not.toBeNull();
    expect(row.totals.gaUsersCurrent).toBe(0);
    expect(row.tier).not.toBe("no-data");
  });

  it("an absent source never counts even if totals arrive for it", () => {
    const totals = {
      gscPositionCurrent: null, gscPositionPrior: null, gscImpressionsCurrent: 0, gscImpressionsPrior: 0,
      gscClicksCurrent: 0, gscClicksPrior: 0, gaUsersCurrent: 900, gaUsersPrior: 100,
      lsaLeadsCurrent: 0, lsaLeadsPrior: 0, adsConversionsCurrent: 0, adsConversionsPrior: 0,
      adsPhoneCallsCurrent: 0, adsPhoneCallsPrior: 0, adsConvRateCurrent: 0, adsConvRatePrior: 0,
      adsInteractionsCurrent: 0, adsInteractionsPrior: 0, adsClicksCurrent: 0, adsClicksPrior: 0,
      gbpViewsCurrent: 0, gbpViewsPrior: 0, gbpCallsDirectionsCurrent: 0, gbpCallsDirectionsPrior: 0,
    };
    const absent = { gsc: false, ga: false, ads: false, lsa: false, gbp: false };
    const h = buildClientHealth(
      [{ clientId: "c", businessName: "C", projectId: null, projectName: null, totals, present: absent }],
      "x"
    );
    expect(h.rows[0].tier).toBe("no-data");
    expect(h.portfolioScore).toBeNull();
  });
});

describe("readDetailed", () => {
  it("renders unconnected sources empty and only queries the connected ones", async () => {
    const { q, calls } = fakeQ((sql) => {
      if (isTotals(sql, "gsc_day"))
        return [totalsRow(201, { clicks: 20, impressions: 400, position_x_impr: 2000 }, { clicks: 10, impressions: 200, position_x_impr: 1200 })];
      return [];
    });
    const d = await readDetailed(q, [{ ...greyClient, sources: [greyClient.sources[0]] }], WIN, "Bright Dental");
    expect(d.configured).toBe(true);
    expect(d.scopeLabel).toBe("Bright Dental");
    expect(d.gsc.summary).toEqual({ clicks: 20, impressions: 400, ctr: 0.05, avgPosition: 5 });
    expect(d.gsc.priorSummary?.avgPosition).toBe(6);
    expect(d.fbAds.perAccount).toEqual([]);
    expect(d.gbp.connected).toBe(false);
    expect(d.lsa.customerIds).toEqual([]);
    expect(d.ghlOpportunities).toBeNull();
    expectOnlyApiViews(calls);
    expect(calls.some((c) => /analytics_api\.(fb_|ads_|ga_|gbp_|lsa_|calls_|forms_|ghl_|callrail_)/.test(c.sql))).toBe(false);
  });
});

// ── Review fixes (C6a fix round 1) ────────────────────────────────────────────

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

describe("I1: metrics the store doesn't hold are not available, never 0", () => {
  it("Ads impression share, form mediums and LSA credit state come back null", async () => {
    const { q } = fakeQ();
    const c = { ...greyClient, lsaCustomerIds: ["1234567890"], sources: [...greyClient.sources, { sourceId: 203, kind: "GHL" as const, externalId: "loc_9", label: null }] };
    const d = await readDetailed(q, [c], WIN, "x");
    expect(d.googleAds.summary.search_impression_share).toBeNull();
    expect(d.googleAds.priorSummary?.search_impression_share).toBeNull();
    expect(d.ghlForms.byMedium).toBeNull();
    expect(d.ghlForms.byPageVisitType).toBeNull();
    expect(d.lsa.byCreditState).toBeNull();
  });
});

describe("I2: Facebook reach is the max daily reach per account", () => {
  it("takes MAX(reach_distinct) per account and sums accounts", async () => {
    const two = { ...magnetClient, sources: [magnetClient.sources[1], { sourceId: 104, kind: "FACEBOOK_ADS" as const, externalId: "act_2", label: null }] };
    const { q, calls } = fakeQ((sql) =>
      isTotals(sql, "fb_day")
        ? [totalsRow(102, { reach: 1000, impressions: 10000 }), totalsRow(104, { reach: 500, impressions: 5000 })]
        : []
    );
    const d = await readDetailed(q, [two], WIN, "x");
    const fbSql = calls.find((c) => isTotals(c.sql, "fb_day"))!.sql;
    expect(fbSql).toMatch(/MAX\(reach_distinct\)/);
    expect(fbSql).not.toMatch(/SUM\(reach_distinct\)/);
    expect(d.fbAds.summary.reach).toBe(1500);
    expect(d.fbAds.summary.frequency).toBe(10);
  });
});

describe("I3: the portfolio's live Bing reads are capped and cached", () => {
  beforeEach(() => {
    clearBingCache();
    (bing.isBingConfigured as jest.Mock).mockReturnValue(true);
  });
  afterEach(() => (bing.isBingConfigured as jest.Mock).mockReturnValue(false));

  it("runs at most 4 at a time and reuses each client's result for 6 hours", async () => {
    let inFlight = 0;
    let peak = 0;
    (bing.fetchBingRankAndTraffic as jest.Mock).mockImplementation(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return [];
    });
    const many = Array.from({ length: 10 }, (_, i) => ({
      ...bareClient,
      id: `ca_${i}`,
      website: `https://site${i}.example`,
    }));
    const { q } = fakeQ();
    await readDetailed(q, many, WIN, "All clients");
    expect(bing.fetchBingRankAndTraffic).toHaveBeenCalledTimes(10);
    expect(peak).toBeLessThanOrEqual(4);
    await readDetailed(q, many, WIN, "All clients");
    expect(bing.fetchBingRankAndTraffic).toHaveBeenCalledTimes(10);
  });
});

describe("I4: GBP staleness is judged against today", () => {
  it("a lone location whose newest day is over 7 days old is stale", () => {
    expect([...findStaleSources(new Map([[1, daysAgo(30)]]), daysAgo(0))]).toEqual([1]);
    expect([...findStaleSources(new Map([[1, daysAgo(3)]]), daysAgo(0))]).toEqual([]);
  });

  it("a single client's dead location is marked stale and its numbers aren't shown as current", async () => {
    const gbpClient = { ...bareClient, sources: [{ sourceId: 301, kind: "GOOGLE_GBP" as const, externalId: "loc-1", label: null }] };
    const { q } = fakeQ((sql) => (/max\(day\)/.test(sql) && sql.includes("gbp_metric_day") ? [{ source_id: 301, latest: daysAgo(30) }] : []));
    const d = await readDetailed(q, [gbpClient], WIN, "x");
    expect(d.gbp.connected).toBe(true);
    expect(d.gbp.hasData).toBe(false);
    expect(d.gbp.stale).toEqual([{ locationId: "loc-1", businessName: gbpClient.businessName, lastDate: daysAgo(30) }]);
  });
});

describe("Calls: HighLevel only, not available until HighLevel is fetched (live)", () => {
  const prev = process.env.OUTBOUND_MODE;
  afterEach(() => {
    process.env.OUTBOUND_MODE = prev;
  });
  const both = {
    ...magnetClient,
    sources: [...magnetClient.sources, { sourceId: 105, kind: "CALLRAIL" as const, externalId: "co_1", label: null }],
  };

  it("outside live: no call query, shown as not available", async () => {
    process.env.OUTBOUND_MODE = "off";
    const { q, calls } = fakeQ();
    const k = await readKpis(q, [both], WIN);
    expect(k.calls.available).toBe(false);
    const d = await readDetailed(q, [both], WIN, "x");
    expect(d.ghlCalls.available).toBe(false);
    expect(calls.some((c) => /analytics_api\.(calls_day|ghl_call|callrail_call)/.test(c.sql))).toBe(false);
  });

  it("in live: HighLevel calls only, never CallRail", async () => {
    process.env.OUTBOUND_MODE = "live";
    (buildOpportunitiesSection as jest.Mock).mockResolvedValue({ connected: true });
    const { q, calls } = fakeQ((sql) => (isTotals(sql, "calls_day") ? [totalsRow(103, { calls: 4 })] : []));
    const k = await readKpis(q, [both], WIN);
    expect(k.calls).toMatchObject({ current: 4, available: true });
    for (const c of calls.filter((x) => x.sql.includes("analytics_api.calls_day"))) expect(c.params[1]).toEqual([103]);
    await readDetailed(q, [both], WIN, "x");
    expect(calls.some((c) => c.sql.includes("analytics_api.callrail_call"))).toBe(false);
  });
});

describe("M1: one LSA rule", () => {
  it("LSA rows are read only for the Ads accounts listed as the client's LSA customers", async () => {
    const { q, calls } = fakeQ();
    await readKpis(q, [greyClient], WIN);
    expect(calls.some((c) => c.sql.includes("analytics_api.lsa_day"))).toBe(false);
    const listed = fakeQ();
    await readKpis(listed.q, [{ ...greyClient, lsaCustomerIds: ["1234567890"] }], WIN);
    expect(listed.calls.some((c) => c.sql.includes("analytics_api.lsa_day"))).toBe(true);
  });
});

describe("M6: every agency, house included, needs tool:analytics", () => {
  it("has no house exception in the client lookup", async () => {
    findMany.mockResolvedValue([]);
    await loadStoreClients({});
    const where = JSON.stringify(findMany.mock.calls[0][0].where);
    expect(where).toContain('"has":"tool:analytics"');
    expect(where).not.toContain("HOUSE");
  });
});

describe("M10: the live HighLevel revenue read runs only when OUTBOUND_MODE=live", () => {
  const prev = process.env.OUTBOUND_MODE;
  afterEach(() => {
    process.env.OUTBOUND_MODE = prev;
  });

  it("is not available outside live, and runs in live", async () => {
    process.env.OUTBOUND_MODE = "off";
    const { q } = fakeQ();
    const d = await readDetailed(q, [magnetClient], WIN, "x");
    expect(buildOpportunitiesSection).not.toHaveBeenCalled();
    expect(d.ghlOpportunities).toMatchObject({ connected: false, notAvailable: true });
    process.env.OUTBOUND_MODE = "live";
    (buildOpportunitiesSection as jest.Mock).mockResolvedValue({ connected: true });
    await readDetailed(q, [magnetClient], WIN, "x");
    expect(buildOpportunitiesSection).toHaveBeenCalledWith("loc_1", WIN, expect.any(Number));
  });
});

describe("readCoverage", () => {
  const gscOnly = (id: string, key: number, ...ids: number[]): StoreClient => ({
    ...bareClient,
    id,
    clientKey: key,
    sources: ids.map((n) => ({ sourceId: n, kind: "GOOGLE_GSC" as const, externalId: `s${n}`, label: null })),
  });

  it("marks a kind covered only when every source starts on or before the prior window", async () => {
    const { q, calls } = fakeQ((sql) =>
      sql.includes("analytics_api.gsc_day ")
        ? [
            { source_id: 1, first: "2026-10-20" },
            { source_id: 2, first: "2026-10-30" },
          ]
        : []
    );
    const a = gscOnly("a", 1, 1);
    const b = gscOnly("b", 2, 2);
    const ab = gscOnly("ab", 3, 1, 2);
    const none = gscOnly("none", 4, 3);
    const cov = await readCoverage(q, [a, b, ab, none, bareClient], WIN);
    expect(cov.get("a")).toEqual({ gsc: true });
    expect(cov.get("b")).toEqual({ gsc: false });
    expect(cov.get("ab")).toEqual({ gsc: false });
    expect(cov.get("none")).toEqual({ gsc: false });
    expect(cov.get("ca_bare")).toEqual({});
    expect(calls.length).toBe(1);
    expect(calls[0].sql).toMatch(/analytics_api\./);
    expect(calls[0].sql).not.toMatch(/analytics_meta/);
  });

  it("a 30-day window accepts a source starting up to 3 days late (60 days of history); a 7-day window none", async () => {
    const win30: WindowRange = { currentStart: "2026-11-03", currentEnd: "2026-12-03", priorStart: "2026-10-04", priorEnd: "2026-11-03", days: 30 };
    const { q } = fakeQ((sql) =>
      sql.includes("analytics_api.gsc_day ")
        ? [
            { source_id: 1, first: "2026-10-06" },
            { source_id: 2, first: "2026-10-08" },
            { source_id: 3, first: "2026-10-26" },
          ]
        : []
    );
    const cov = await readCoverage(q, [gscOnly("late2", 1, 1), gscOnly("late4", 2, 2)], win30);
    expect(cov.get("late2")).toEqual({ gsc: true });
    expect(cov.get("late4")).toEqual({ gsc: false });
    const cov7 = await readCoverage(q, [gscOnly("late1", 3, 3)], WIN);
    expect(cov7.get("late1")).toEqual({ gsc: false });
    expect(coverageSlackDays(30)).toBe(3);
    expect(coverageSlackDays(7)).toBe(0);
    expect(coverageSlackDays(90)).toBe(3);
  });

  it("a custom range longer than history reads uncovered", async () => {
    const { q } = fakeQ(() => [{ source_id: 1, first: "2026-09-01" }]);
    const cov = await readCoverage(q, [gscOnly("a", 1, 1)], { ...WIN, priorStart: "2026-06-01" });
    expect(cov.get("a")).toEqual({ gsc: false });
  });

  describe("HighLevel forms coverage", () => {
    const prev = process.env.OUTBOUND_MODE;
    afterEach(() => {
      process.env.OUTBOUND_MODE = prev;
    });
    const ghl: StoreClient = {
      ...bareClient,
      id: "g",
      clientKey: 9,
      sources: [{ sourceId: 7, kind: "GHL" as const, externalId: "loc", label: null }],
    };

    it("ignores GHL sources before HighLevel is fetched", async () => {
      process.env.OUTBOUND_MODE = "off";
      const { q, calls } = fakeQ(() => [{ source_id: 7, first: "2026-10-01" }]);
      const cov = await readCoverage(q, [ghl], WIN);
      expect(cov.get("g")).toEqual({});
      expect(calls.length).toBe(0);
    });

    it("counts GHL forms once live", async () => {
      process.env.OUTBOUND_MODE = "live";
      const { q } = fakeQ(() => [{ source_id: 7, first: "2026-10-01" }]);
      const cov = await readCoverage(q, [ghl], WIN);
      expect(cov.get("g")).toEqual({ forms: true });
    });
  });
});

describe("readLoadedThrough", () => {
  it("returns the newest stored day per kind from analytics_api only", async () => {
    const client: StoreClient = {
      ...bareClient,
      id: "x",
      clientKey: 1,
      sources: [{ sourceId: 1, kind: "GOOGLE_GSC" as const, externalId: "s1", label: null }],
    };
    const { q, calls } = fakeQ((sql) => (sql.includes("analytics_api.gsc_day ") ? [{ source_id: 1, last: "2026-12-07" }] : []));
    expect(await readLoadedThrough(q, client)).toEqual([{ kind: "gsc", through: "2026-12-07" }]);
    expect(calls.length).toBe(1);
    expect(calls[0].sql).toMatch(/analytics_api\./);
    expect(calls[0].sql).not.toMatch(/analytics_meta/);
  });
});

describe("readSearchHistory: the long history reads daily series only", () => {
  const win: WindowRange = { currentStart: "2025-05-01", currentEnd: "2026-12-01", priorStart: "2023-10-01", priorEnd: "2025-05-01", days: 579 };
  const withGbp: StoreClient = {
    ...magnetClient,
    sources: [...magnetClient.sources, { sourceId: 104, kind: "GOOGLE_GBP", externalId: "locations/1", label: null }],
  };

  it("reads Search Console clicks per day from gsc_day, never the query and page totals", async () => {
    const { q, calls } = fakeQ((sql) => {
      if (sql.includes("analytics_api.gsc_day")) return [{ day: "2026-11-02", clicks: 12, impressions: 340 }];
      if (/max\(day\)/.test(sql) && sql.includes("gbp_metric_day")) return [{ source_id: 104, latest: daysAgo(2) }];
      if (sql.includes("analytics_api.gbp_metric_day")) return [{ day: "2026-11-02", views: 50, actions: 4 }];
      return [];
    });
    const r = await readSearchHistory(q, withGbp, win);
    expect(r.gsc?.daily).toEqual([{ date: "2026-11-02", clicks: 12, impressions: 340 }]);
    expect(r.gbp?.daily).toEqual([{ date: "2026-11-02", views: 50, actions: 4 }]);
    expect(calls.some((c) => c.sql.includes("gsc_query_page_day"))).toBe(false);
    // One daily statement per source kind (plus GBP's freshness check): no window totals, no prior window.
    expect(calls.filter((c) => c.sql.includes("analytics_api.gsc_day"))).toHaveLength(1);
    expect(calls.every((c) => !c.params.includes(win.priorStart))).toBe(true);
    expectOnlyApiViews(calls);
  });

  it("leaves out a kind the client hasn't connected without querying it", async () => {
    const { q, calls } = fakeQ();
    const r = await readSearchHistory(q, greyClient, win);
    expect(r.gbp).toBeNull();
    expect(r.gsc?.daily).toEqual([]);
    expect(calls.some((c) => c.sql.includes("gbp_metric_day"))).toBe(false);
  });

  it("drops a stale Business Profile location", async () => {
    const { q, calls } = fakeQ((sql) => (/max\(day\)/.test(sql) && sql.includes("gbp_metric_day") ? [{ source_id: 104, latest: daysAgo(30) }] : []));
    const r = await readSearchHistory(q, withGbp, win);
    expect(r.gbp?.daily).toEqual([]);
    expect(calls.filter((c) => c.sql.includes("gbp_metric_day") && !/max\(day\)/.test(c.sql))).toHaveLength(0);
  });
});
