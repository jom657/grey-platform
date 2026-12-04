import { buildAgencySummary } from "../agency-summary";
import type { ClientHealthRow, ClientHealthTotals, ClientTier } from "../analysis-types";

const ZERO: ClientHealthTotals = {
  gscPositionCurrent: null, gscPositionPrior: null, gscImpressionsCurrent: 0, gscImpressionsPrior: 0,
  gscClicksCurrent: 0, gscClicksPrior: 0, gaUsersCurrent: 0, gaUsersPrior: 0, lsaLeadsCurrent: 0, lsaLeadsPrior: 0,
  adsConversionsCurrent: 0, adsConversionsPrior: 0, adsPhoneCallsCurrent: 0, adsPhoneCallsPrior: 0,
  adsConvRateCurrent: 0, adsConvRatePrior: 0, adsInteractionsCurrent: 0, adsInteractionsPrior: 0,
  adsClicksCurrent: 0, adsClicksPrior: 0, gbpViewsCurrent: 0, gbpViewsPrior: 0,
  gbpCallsDirectionsCurrent: 0, gbpCallsDirectionsPrior: 0,
};

function row(clientId: string, tier: ClientTier, score: number, totals: Partial<ClientHealthTotals> = {}): ClientHealthRow {
  return {
    clientId, businessName: clientId, projectId: null, projectName: null, score, tier,
    subScores: { rank: null, traffic: null, leads: null, ads: null }, totals: { ...ZERO, ...totals },
  };
}

const AGENCIES = [
  { id: "a_magnet", name: "Magnet Marketing" },
  { id: "a_seo", name: "Agency SEO" },
  { id: "a_empty", name: "Empty Agency" },
];
const OWNER = new Map([
  ["m1", "a_magnet"], ["m2", "a_magnet"], ["m3", "a_magnet"],
  ["s1", "a_seo"], ["s2", "a_seo"],
]);

describe("buildAgencySummary", () => {
  const rows = [
    row("m1", "star", 80, { gscClicksCurrent: 120, gscClicksPrior: 100, lsaLeadsCurrent: 4, adsConversionsCurrent: 6, lsaLeadsPrior: 5, adsConversionsPrior: 5 }),
    row("m2", "stable", 50, { gscClicksCurrent: 30, gscClicksPrior: 20, gbpCallsDirectionsCurrent: 9, gbpCallsDirectionsPrior: 12 }),
    row("m3", "tracking-issue", 0),
    row("s1", "critical", 20, { gscClicksCurrent: 10, gscClicksPrior: 40 }),
    row("s2", "at-risk", 36),
    row("x1", "star", 99), // a client on no listed agency is ignored
  ];
  const out = buildAgencySummary(AGENCIES, rows, OWNER);
  const by = (id: string) => out.find((r) => r.agencyId === id)!;

  it("scores each agency from its rated clients only", () => {
    expect(by("a_magnet").score).toBe(65); // (80 + 50) / 2; the tracking issue isn't rated
    expect(by("a_seo").score).toBe(28);
    expect(by("a_empty").score).toBeNull();
  });

  it("counts improving, steady, declining and needs attention", () => {
    expect(by("a_magnet")).toMatchObject({ clientCount: 3, improving: 1, steady: 1, declining: 0, needsAttention: 1 });
    expect(by("a_seo")).toMatchObject({ clientCount: 2, improving: 0, steady: 0, declining: 2, needsAttention: 1 });
    expect(by("a_empty")).toMatchObject({ clientCount: 0, improving: 0, needsAttention: 0 });
  });

  it("sums search clicks, GBP actions and leads with the % change", () => {
    expect(by("a_magnet").searchClicks).toEqual({ current: 150, prior: 120, deltaPct: 25 });
    expect(by("a_magnet").gbpActions).toEqual({ current: 9, prior: 12, deltaPct: -25 });
    expect(by("a_magnet").leads).toEqual({ current: 10, prior: 10, deltaPct: 0 });
    expect(by("a_seo").searchClicks.deltaPct).toBe(-75);
    expect(by("a_empty").leads).toEqual({ current: 0, prior: 0, deltaPct: null });
  });

  it("sorts worst score first and agencies with no score last", () => {
    expect(out.map((r) => r.agencyId)).toEqual(["a_seo", "a_magnet", "a_empty"]);
  });
});
