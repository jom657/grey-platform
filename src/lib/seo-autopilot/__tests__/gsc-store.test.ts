const findFirst = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));
const query = jest.fn();
const withTenantRead = jest.fn((_key: number, fn: (q: { query: typeof query }) => Promise<unknown>) => fn({ query }));
const withReader = jest.fn();
jest.mock("@/lib/analytics-store/db", () => ({
  withTenantRead: (key: number, fn: (q: { query: typeof query }) => Promise<unknown>) => withTenantRead(key, fn),
  withReader: (...a: unknown[]) => withReader(...a),
}));
const getAgencyAnalytics = jest.fn();
jest.mock("@/lib/platform/agency-info", () => ({ getAgencyAnalytics: (...a: unknown[]) => getAgencyAnalytics(...a) }));

import { loadGscScope, gscQuery } from "@/lib/seo-autopilot/gsc-store";

beforeEach(() => {
  findFirst.mockReset();
  query.mockReset();
  withTenantRead.mockClear();
  withReader.mockReset();
  getAgencyAnalytics.mockReset();
  getAgencyAnalytics.mockImplementation(async (id: string) => ({ analyticsKey: id === "agA" ? 3 : 4, enabled: false }));
});

const id = (service: string, analyticsKey: number, over: Record<string, unknown> = {}) => ({
  service,
  analyticsKey,
  active: true,
  releasedAt: null,
  ...over,
});

describe("loadGscScope", () => {
  test("collects active, unreleased GSC ids, ignores GA and released ones, and adds the agency key", async () => {
    findFirst.mockResolvedValue({
      agencyId: "agA",
      analyticsKey: 7,
      dataSources: [
        { ids: [id("GOOGLE_GSC", 11), id("GOOGLE_GSC", 12), id("GOOGLE_GSC", 13, { releasedAt: new Date() })] },
        { ids: [id("GOOGLE_ANALYTICS", 14), id("GOOGLE_GSC", 15, { active: false })] },
      ],
    });
    expect(await loadGscScope("c1")).toEqual({ agencyKey: 3, clientKey: 7, sourceIds: [11, 12] });
    expect(getAgencyAnalytics).toHaveBeenCalledWith("agA");
    expect(findFirst.mock.calls[0][0].select).toMatchObject({ agencyId: true, analyticsKey: true });
  });
  test("works without tool:analytics (SEO Fixes doesn't need it)", async () => {
    findFirst.mockResolvedValue({ agencyId: "agB", analyticsKey: 7, dataSources: [{ ids: [id("GOOGLE_GSC", 11)] }] });
    getAgencyAnalytics.mockResolvedValue({ analyticsKey: 4, enabled: false });
    expect(await loadGscScope("c1")).toEqual({ agencyKey: 4, clientKey: 7, sourceIds: [11] });
  });
  test("null without analyticsKey, without a GSC id, for an unknown client, or without the agency's key", async () => {
    findFirst.mockResolvedValueOnce({ agencyId: "agA", analyticsKey: null, dataSources: [{ ids: [id("GOOGLE_GSC", 11)] }] });
    expect(await loadGscScope("c1")).toBeNull();
    findFirst.mockResolvedValueOnce({ agencyId: "agA", analyticsKey: 7, dataSources: [{ ids: [id("GOOGLE_ANALYTICS", 14)] }] });
    expect(await loadGscScope("c1")).toBeNull();
    findFirst.mockResolvedValueOnce(null);
    expect(await loadGscScope("nope")).toBeNull();
    findFirst.mockResolvedValueOnce({ agencyId: "gone", analyticsKey: 7, dataSources: [{ ids: [id("GOOGLE_GSC", 11)] }] });
    getAgencyAnalytics.mockResolvedValueOnce(null);
    expect(await loadGscScope("c1")).toBeNull();
  });
  test("a tenant-style db that hides another agency's client gives null, without an agency lookup", async () => {
    const tenant = { clientAccount: { findFirst: jest.fn().mockResolvedValue(null) } };
    expect(await loadGscScope("other-agency-client", tenant)).toBeNull();
    expect(tenant.clientAccount.findFirst).toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
    expect(getAgencyAnalytics).not.toHaveBeenCalled();
  });
});

describe("gscQuery", () => {
  test("runs on the tenant login for the scope's agency, never the team reader", async () => {
    query.mockResolvedValue({ rows: [{ a: 1 }] });
    const rows = await gscQuery({ agencyKey: 3, clientKey: 7, sourceIds: [11, 12] }, "SELECT 1", ["x", 2]);
    expect(rows).toEqual([{ a: 1 }]);
    expect(withTenantRead).toHaveBeenCalledTimes(1);
    expect(withTenantRead.mock.calls[0][0]).toBe(3);
    expect(withReader).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith("SELECT 1", [7, [11, 12], "x", 2]);
  });
  test("another agency's scope uses that agency's key", async () => {
    query.mockResolvedValue({ rows: [] });
    await gscQuery({ agencyKey: 4, clientKey: 9, sourceIds: [20] }, "SELECT 1", []);
    expect(withTenantRead.mock.calls[0][0]).toBe(4);
  });
});
