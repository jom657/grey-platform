jest.mock("@/lib/project-analytics/access", () => ({ requireProjectAnalyticsAccess: jest.fn() }));
jest.mock("@/lib/analytics-store/read", () => ({
  highLevelAvailable: jest.fn(() => false),
  loadStoreClients: jest.fn(),
  platformLinks: jest.fn(() => ({ gsc: true })),
  readCoverage: jest.fn(),
  readHealthInputs: jest.fn(),
  readTrends: jest.fn(),
  storeAccessFor: jest.fn(() => ({ kind: "team" })),
  withStore: jest.fn((_a: unknown, fn: (q: unknown) => unknown) => fn("Q")),
}));

import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";
import * as read from "@/lib/analytics-store/read";
import { getProjectAnalyticsSummary } from "../project-analytics-summary";
import type { ClientHealthTotals } from "@/lib/analytics/analysis-types";

const ZERO: ClientHealthTotals = {
  gscPositionCurrent: null, gscPositionPrior: null, gscImpressionsCurrent: 0, gscImpressionsPrior: 0,
  gscClicksCurrent: 0, gscClicksPrior: 0, gaUsersCurrent: 0, gaUsersPrior: 0, lsaLeadsCurrent: 0, lsaLeadsPrior: 0,
  adsConversionsCurrent: 0, adsConversionsPrior: 0, adsPhoneCallsCurrent: 0, adsPhoneCallsPrior: 0,
  adsConvRateCurrent: 0, adsConvRatePrior: 0, adsInteractionsCurrent: 0, adsInteractionsPrior: 0,
  adsClicksCurrent: 0, adsClicksPrior: 0, gbpViewsCurrent: 0, gbpViewsPrior: 0,
  gbpCallsDirectionsCurrent: 0, gbpCallsDirectionsPrior: 0,
};

async function verdictFor(covered: boolean) {
  process.env.ANALYTICS_READER_URL = "x";
  process.env.ANALYTICS_TENANT_URL = "x";
  (requireProjectAnalyticsAccess as jest.Mock).mockResolvedValue({ clientAccountId: "c1", isClient: false });
  (read.loadStoreClients as jest.Mock).mockResolvedValue([{ id: "c1", businessName: "New" }]);
  (read.readTrends as jest.Mock).mockResolvedValue({ series: { gscClicks: [0, 400], position: [null, null], gscImpressions: [0, 9000] }, buckets: [], gbpBuckets: [], gbpStale: [] });
  (read.readCoverage as jest.Mock).mockResolvedValue(new Map([["c1", { gsc: covered }]]));
  (read.readHealthInputs as jest.Mock).mockResolvedValue([
    {
      clientId: "c1", businessName: "New",
      present: { gsc: true, ga: false, ads: false, lsa: false, gbp: false },
      totals: { ...ZERO, gscClicksCurrent: 400, gscClicksPrior: 0, gscImpressionsCurrent: 9000, gscImpressionsPrior: 0 },
    },
  ]);
  const r = await getProjectAnalyticsSummary("p1", "month");
  if (r.state !== "ready") throw new Error("not ready");
  return r.verdict;
}

describe("getProjectAnalyticsSummary coverage", () => {
  it("a client whose GSC prior window isn't covered is no-data, not Better", async () => {
    const v = await verdictFor(false);
    expect(v.tier).toBe("no-data");
    expect(v.score).toBe(50);
  });

  it("the same client with covered history scores as growth", async () => {
    const v = await verdictFor(true);
    expect(v.score).toBeGreaterThan(50);
  });
});
