const loadGscScope = jest.fn();
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: (...a: unknown[]) => loadGscScope(...a) }));
const fetchPageMetrics = jest.fn();
jest.mock("@/lib/seo-autopilot/gsc", () => ({ fetchPageMetrics: (...a: unknown[]) => fetchPageMetrics(...a) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findFirst: jest.fn() } } }));

import prisma from "@/lib/prisma";
import { seoFixBaseline } from "@/lib/seo-autopilot/baseline";

const scope = { agencyKey: 3, clientKey: 7, sourceIds: [11] };
const now = new Date("2026-12-10T12:00:00Z");
const fix = (over: Record<string, unknown> = {}) => ({
  clientAccountId: "cA",
  pageUrl: "https://a.example/x",
  type: "TITLE_META",
  query: "water heater repair",
  ...over,
});

beforeEach(() => {
  loadGscScope.mockReset();
  fetchPageMetrics.mockReset();
  fetchPageMetrics.mockResolvedValue({ clicks: 5, impressions: 100, ctr: 0.05, position: 4 });
});

test("undefined when the client has no linked Search Console; no store read", async () => {
  loadGscScope.mockResolvedValue(null);
  expect(await seoFixBaseline(fix(), undefined, now)).toBeUndefined();
  expect(fetchPageMetrics).not.toHaveBeenCalled();
});

test("uses the db it's given: a client hidden by a tenant db gives undefined, with no store call", async () => {
  const tenant = { clientAccount: { findFirst: jest.fn() } };
  loadGscScope.mockImplementation(async (_id: string, db: unknown) => (db === tenant ? null : scope));
  expect(await seoFixBaseline(fix(), tenant, now)).toBeUndefined();
  expect(loadGscScope).toHaveBeenCalledWith("cA", tenant);
  expect(fetchPageMetrics).not.toHaveBeenCalled();
});

test("defaults to the platform db (team path)", async () => {
  loadGscScope.mockResolvedValue(scope);
  await seoFixBaseline(fix(), undefined, now);
  expect(loadGscScope).toHaveBeenCalledWith("cA", prisma);
});

test("reads the 28 days ending now, with the query for TITLE_META", async () => {
  loadGscScope.mockResolvedValue(scope);
  expect(await seoFixBaseline(fix(), undefined, now)).toEqual({ clicks: 5, impressions: 100, ctr: 0.05, position: 4 });
  const [s, url, from, to, q] = fetchPageMetrics.mock.calls[0];
  expect(s).toBe(scope);
  expect(url).toBe("https://a.example/x");
  expect((from as Date).toISOString()).toBe("2026-11-12T12:00:00.000Z");
  expect(to).toBe(now);
  expect(q).toBe("water heater repair");
});

test.each(["SCHEMA", "REFRESH", "CHECK_INDEXING"])("no query for %s", async (type) => {
  loadGscScope.mockResolvedValue(scope);
  await seoFixBaseline(fix({ type }), undefined, now);
  expect(fetchPageMetrics.mock.calls[0][4]).toBeNull();
});
