import { FetchHttpError, googleErrorReason } from "../types";

const ADS_400 = JSON.stringify({
  error: {
    code: 400,
    message: "Request contains an invalid argument.",
    status: "INVALID_ARGUMENT",
    details: [
      {
        "@type": "type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure",
        errors: [{ errorCode: { queryError: "PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE" }, message: "Metric is not allowed." }],
        requestId: "x".repeat(400),
      },
    ],
  },
});

describe("Google error reasons", () => {
  it("pulls Ads' error code and message out of the body", () => {
    expect(googleErrorReason(ADS_400)).toBe("queryError=PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE: Metric is not allowed.");
  });

  it("puts the reason first in the error, even when the body is long", () => {
    const err = new FetchHttpError(400, "Google Ads", ADS_400);
    expect(err.message).toMatch(/^Google Ads returned 400: queryError=PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE: Metric is not allowed\. \| /);
  });

  it("reads the standard Google error shape, cut to 200 characters", () => {
    const std = JSON.stringify({ error: { code: 400, message: "m".repeat(500), status: "INVALID_ARGUMENT", errors: [{ reason: "badRequest", message: "m".repeat(500) }] } });
    const r = googleErrorReason(std);
    expect(r).toMatch(/^badRequest: m+$/);
    expect(r!.length).toBe(200);
    expect(googleErrorReason(JSON.stringify({ error: { code: 400, message: "Bad thing", status: "INVALID_ARGUMENT" } }))).toBe("INVALID_ARGUMENT: Bad thing");
    expect(googleErrorReason(JSON.stringify({ error: { code: 400 } }))).toBeNull();
  });

  it("keeps a plain excerpt for bodies without a reason", () => {
    expect(googleErrorReason("not json")).toBeNull();
    expect(new FetchHttpError(500, "HighLevel", "boom").message).toBe("HighLevel returned 500: boom");
  });
});
