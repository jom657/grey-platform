import { buildClientHealth, coveredPresence } from "../health-score";
import type { ClientHealthTotals } from "../analysis-types";

const ZERO: ClientHealthTotals = {
  gscPositionCurrent: null, gscPositionPrior: null, gscImpressionsCurrent: 0, gscImpressionsPrior: 0,
  gscClicksCurrent: 0, gscClicksPrior: 0, gaUsersCurrent: 0, gaUsersPrior: 0, lsaLeadsCurrent: 0, lsaLeadsPrior: 0,
  adsConversionsCurrent: 0, adsConversionsPrior: 0, adsPhoneCallsCurrent: 0, adsPhoneCallsPrior: 0,
  adsConvRateCurrent: 0, adsConvRatePrior: 0, adsInteractionsCurrent: 0, adsInteractionsPrior: 0,
  adsClicksCurrent: 0, adsClicksPrior: 0, gbpViewsCurrent: 0, gbpViewsPrior: 0,
  gbpCallsDirectionsCurrent: 0, gbpCallsDirectionsPrior: 0,
};

describe("coveredPresence", () => {
  it("drops uncovered sources", () => {
    expect(
      coveredPresence({ gsc: true, ga: true, ads: false, lsa: false, gbp: true }, { gsc: true, ga: false })
    ).toEqual({ gsc: true, ga: false, ads: false, lsa: false, gbp: false });
  });

  it("a client linked 30 days ago is no-data, not Star", () => {
    const present = coveredPresence({ gsc: true, ga: false, ads: false, lsa: false, gbp: false }, { gsc: false });
    const out = buildClientHealth(
      [
        {
          clientId: "c1", businessName: "New", projectId: null, projectName: null, present,
          totals: { ...ZERO, gscClicksCurrent: 400, gscClicksPrior: 0, gscImpressionsCurrent: 9000, gscImpressionsPrior: 0 },
        },
      ],
      "x"
    );
    expect(out.rows[0].tier).toBe("no-data");
  });
});
