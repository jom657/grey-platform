import { computeClientHeadline } from "../analysis";
import type { ClientHealthRow } from "../analysis-types";

function makeRow(overrides: Partial<ClientHealthRow> = {}): ClientHealthRow {
  return {
    magnetClientId: 1,
    businessName: "Acme",
    projectId: null,
    projectName: null,
    score: 50,
    tier: "stable",
    subScores: { rank: null, traffic: null, leads: null, ads: null },
    totals: {
      gscImpressionsCurrent: 0,
      gscImpressionsPrior: 0,
      gscClicksCurrent: 0,
      gscClicksPrior: 0,
      gscPositionCurrent: null,
      gscPositionPrior: null,
      gaUsersCurrent: 0,
      gaUsersPrior: 0,
      lsaLeadsCurrent: 0,
      lsaLeadsPrior: 0,
      adsConversionsCurrent: 0,
      adsConversionsPrior: 0,
      adsPhoneCallsCurrent: 0,
      adsPhoneCallsPrior: 0,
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
    },
    ...overrides,
  };
}

describe("computeClientHeadline", () => {
  it("returns a 'not enough data' bullet when no row has any sub-score", () => {
    const out = computeClientHeadline([makeRow()], "Last 30 days");
    expect(out).toHaveLength(1);
    expect(out[0].tone).toBe("neutral");
    expect(out[0].text.toLowerCase()).toMatch(/not enough data/);
  });

  it("emits a positive Rank bullet for improved position", () => {
    const row = makeRow({
      subScores: { rank: 80, traffic: 10, leads: null, ads: null },
      totals: {
        ...makeRow().totals,
        gscPositionCurrent: 16.5,
        gscPositionPrior: 20.5,
        gscImpressionsCurrent: 5000,
        gscImpressionsPrior: 4500,
      },
    });
    const out = computeClientHeadline([row], "Last 30 days");
    const rankBullet = out.find((b) => b.label === "Rank");
    expect(rankBullet).toBeDefined();
    expect(rankBullet!.tone).toBe("positive");
    expect(rankBullet!.text).toMatch(/improved/);
  });

  it("emits a negative Traffic bullet for collapsing clicks", () => {
    const row = makeRow({
      subScores: { rank: null, traffic: -80, leads: null, ads: null },
      totals: {
        ...makeRow().totals,
        gscClicksCurrent: 600,
        gscClicksPrior: 3000,
      },
    });
    const out = computeClientHeadline([row], "Last 30 days");
    const trafficBullet = out.find((b) => b.label === "Traffic");
    expect(trafficBullet).toBeDefined();
    expect(trafficBullet!.tone).toBe("negative");
    expect(trafficBullet!.text).toMatch(/down/);
  });

  it("renders flat sub-scores as neutral bullets", () => {
    const row = makeRow({
      subScores: { rank: 0, traffic: 0, leads: 0, ads: 0 },
      totals: {
        ...makeRow().totals,
        gscClicksCurrent: 1000,
        gscClicksPrior: 1000,
      },
    });
    const out = computeClientHeadline([row], "Last 30 days");
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((b) => b.tone === "neutral")).toBe(true);
  });

  it("caps output at 3 bullets even when all four sub-scores are present", () => {
    const row = makeRow({
      subScores: { rank: 30, traffic: 30, leads: 30, ads: 30 },
      totals: {
        ...makeRow().totals,
        gscPositionCurrent: 10,
        gscPositionPrior: 14,
        gscImpressionsCurrent: 1000,
        gscImpressionsPrior: 800,
        gscClicksCurrent: 200,
        gscClicksPrior: 150,
        lsaLeadsCurrent: 10,
        lsaLeadsPrior: 5,
        adsConversionsCurrent: 8,
        adsConversionsPrior: 6,
      },
    });
    const out = computeClientHeadline([row], "Last 30 days");
    expect(out.length).toBeLessThanOrEqual(3);
  });
});
