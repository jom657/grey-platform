// Analytics store reader (Task C6a): the Analytics pages read the analytics_api
// views, keyed on ClientAccount, for every client the same way (Magnet's and a
// grey-account agency's). Unit tests with a fake query surface; the RLS path is
// covered against a real database by read.integration.test.ts.

jest.mock("@/lib/analytics-store/db", () => ({
  withReader: jest.fn(),
  withTenantRead: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { withReader, withTenantRead } from "@/lib/analytics-store/db";
import {
  loadStoreClients,
  platformLinks,
  readClientRows,
  readDetailed,
  readHealthInputs,
  readKpis,
  storeAccessFor,
  withStore,
  type StoreClient,
} from "@/lib/analytics-store/read";
import { buildClientHealth } from "@/lib/analytics/health-score";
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
    const { q, calls } = fakeQ((sql) => {
      if (isTotals(sql, "fb_day")) return [totalsRow(102, { cost_micros: 12_500_000 }, { cost_micros: 10_000_000 })];
      if (isTotals(sql, "ads_day")) return [totalsRow(202, { cost_micros: 7_500_000 }, { cost_micros: 0 })];
      if (isTotals(sql, "forms_day")) return [totalsRow(103, { submissions: 4 }, { submissions: 2 })];
      if (isTotals(sql, "lsa_day")) return [totalsRow(202, { leads: 3 }, { leads: 1 })];
      if (isTotals(sql, "gsc_day"))
        return [
          totalsRow(101, { clicks: 10, impressions: 100 }, { clicks: 5, impressions: 50 }),
          totalsRow(201, { clicks: 20, impressions: 400 }, { clicks: 20, impressions: 300 }),
        ];
      return [];
    });
    const k = await readKpis(q, [magnetClient, greyClient], WIN);
    expect(k.spend).toMatchObject({ current: 20, prior: 10, fb: 12.5, google: 7.5, deltaPct: 100 });
    expect(k.leads).toMatchObject({ current: 7, prior: 3, ghlForms: 4, lsa: 3 });
    expect(k.gscClicks).toMatchObject({ current: 30, prior: 25 });
    expect(k.gscImpressions).toMatchObject({ current: 500, prior: 350 });
    expect(k.leadsByDay).toHaveLength(7);
    expectOnlyApiViews(calls);
    // Both agencies' client keys are in scope; no GA / GBP source → no query.
    expect(calls.some((c) => (c.params[0] as number[]).includes(11) && (c.params[0] as number[]).includes(22))).toBe(true);
    expect(calls.some((c) => /analytics_api\.(ga_day|gbp_metric_day)/.test(c.sql))).toBe(false);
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
