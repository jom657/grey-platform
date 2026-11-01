jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));

import { computeSubScores } from "../health-score";
import type { ClientHealthTotals } from "../analysis-types";

const base: ClientHealthTotals = {
  gscPositionCurrent: 8,
  gscPositionPrior: 10,
  gscImpressionsCurrent: 1200,
  gscImpressionsPrior: 1000,
  gscClicksCurrent: 0,
  gscClicksPrior: 0,
  gaUsersCurrent: 0,
  gaUsersPrior: 0,
  lsaLeadsCurrent: 12,
  lsaLeadsPrior: 10,
  adsConversionsCurrent: 8,
  adsConversionsPrior: 10,
  adsPhoneCallsCurrent: 6,
  adsPhoneCallsPrior: 5,
  adsConvRateCurrent: 0,
  adsConvRatePrior: 0,
  adsInteractionsCurrent: 0,
  adsInteractionsPrior: 0,
  adsClicksCurrent: 0,
  adsClicksPrior: 0,
  gbpViewsCurrent: 0,
  gbpViewsPrior: 0,
  gbpCallsDirectionsCurrent: 0,
  gbpCallsDirectionsPrior: 0,
};

// Same math as health-score: smoothed pct delta capped at +-100.
const d = (cur: number, pri: number, s: number) =>
  Math.max(-100, Math.min(100, Math.round(((cur - pri) / (pri + s)) * 100)));

describe("computeSubScores GBP", () => {
  it("no-GBP client keeps today's ratios", () => {
    const pos = -d(8, 10, 0);
    const imp = d(1200, 1000, 100);
    const expectedRank = (pos * 0.6 + imp * 0.4) / 1.0;
    const lsa = d(12, 10, 3);
    const conv = d(8, 10, 3);
    const calls = d(6, 5, 3);
    const expectedLeads = (lsa * 0.4 + conv * 0.35 + calls * 0.25) / 1.0;
    const s = computeSubScores(base);
    expect(Math.abs((s.rank as number) - expectedRank)).toBeLessThan(1e-9);
    expect(Math.abs((s.leads as number) - expectedLeads)).toBeLessThan(1e-9);
  });

  it("GBP below floors is ignored", () => {
    const a = computeSubScores(base);
    const b = computeSubScores({
      ...base,
      gbpViewsCurrent: 60,
      gbpViewsPrior: 50,
      gbpCallsDirectionsCurrent: 2,
      gbpCallsDirectionsPrior: 1,
    });
    expect(b).toEqual(a);
  });

  it("GBP views drop pulls rank down", () => {
    const flat = computeSubScores({ ...base, gbpViewsPrior: 1000, gbpViewsCurrent: 1000 });
    const drop = computeSubScores({ ...base, gbpViewsPrior: 1000, gbpViewsCurrent: 500 });
    expect(drop.rank as number).toBeLessThan(flat.rank as number);
  });

  it("GBP calls+directions counts in leads", () => {
    const s = computeSubScores({
      ...base,
      lsaLeadsCurrent: 0,
      lsaLeadsPrior: 0,
      adsConversionsCurrent: 0,
      adsConversionsPrior: 0,
      adsPhoneCallsCurrent: 0,
      adsPhoneCallsPrior: 0,
      gbpCallsDirectionsPrior: 20,
      gbpCallsDirectionsCurrent: 40,
    });
    expect(s.leads as number).toBeGreaterThan(0);
  });
});
