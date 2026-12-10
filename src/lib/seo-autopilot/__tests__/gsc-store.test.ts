const findFirst = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));
const query = jest.fn();
jest.mock("@/lib/analytics-store/db", () => ({
  withReader: (fn: (q: { query: typeof query }) => Promise<unknown>) => fn({ query }),
}));

import { loadGscScope, gscQuery } from "@/lib/seo-autopilot/gsc-store";

beforeEach(() => {
  findFirst.mockReset();
  query.mockReset();
});

const id = (service: string, analyticsKey: number, over: Record<string, unknown> = {}) => ({
  service,
  analyticsKey,
  active: true,
  releasedAt: null,
  ...over,
});

describe("loadGscScope", () => {
  test("collects active, unreleased GSC ids and ignores GA and released ones", async () => {
    findFirst.mockResolvedValue({
      analyticsKey: 7,
      dataSources: [
        { ids: [id("GOOGLE_GSC", 11), id("GOOGLE_GSC", 12), id("GOOGLE_GSC", 13, { releasedAt: new Date() })] },
        { ids: [id("GOOGLE_ANALYTICS", 14), id("GOOGLE_GSC", 15, { active: false })] },
      ],
    });
    expect(await loadGscScope("c1")).toEqual({ clientKey: 7, sourceIds: [11, 12] });
  });
  test("null without analyticsKey, without a GSC id, or for an unknown client", async () => {
    findFirst.mockResolvedValueOnce({ analyticsKey: null, dataSources: [{ ids: [id("GOOGLE_GSC", 11)] }] });
    expect(await loadGscScope("c1")).toBeNull();
    findFirst.mockResolvedValueOnce({ analyticsKey: 7, dataSources: [{ ids: [id("GOOGLE_ANALYTICS", 14)] }] });
    expect(await loadGscScope("c1")).toBeNull();
    findFirst.mockResolvedValueOnce(null);
    expect(await loadGscScope("nope")).toBeNull();
  });
  test("a tenant-style db that hides another agency's client gives null", async () => {
    const tenant = { clientAccount: { findFirst: jest.fn().mockResolvedValue(null) } };
    expect(await loadGscScope("other-agency-client", tenant)).toBeNull();
    expect(tenant.clientAccount.findFirst).toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe("gscQuery", () => {
  test("passes clientKey and sourceIds first, then the caller's params", async () => {
    query.mockResolvedValue({ rows: [{ a: 1 }] });
    const rows = await gscQuery({ clientKey: 7, sourceIds: [11, 12] }, "SELECT 1", ["x", 2]);
    expect(rows).toEqual([{ a: 1 }]);
    expect(query).toHaveBeenCalledWith("SELECT 1", [7, [11, 12], "x", 2]);
  });
});
