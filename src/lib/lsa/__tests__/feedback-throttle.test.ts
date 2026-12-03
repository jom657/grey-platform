import {
  provideLeadFeedback,
  searchLeads,
  parseRetryAfterSeconds,
  adsQuotaPausedMessage,
  adsQuotaPausedUntil,
  resetAdsQuotaPause,
  AdsQuotaPausedError,
  adsFailureInfo,
} from "@/lib/lsa/ads-api";
import { autoSubmitRatingsForCustomer, AUTO_SUBMIT_PER_RUN } from "@/lib/lsa/auto-rate-run";
import { submitRatingOnce } from "@/lib/lsa/submit-rating";
import prisma from "@/lib/prisma";

// The customer's resolved login (B3: ClientDataSourceId owner → resolveClientLogin).
jest.mock("@/lib/lsa/login", () => ({
  lsaLoginFor: jest.fn().mockResolvedValue({ clientAccountId: "c1", token: "tok", developerToken: "dev", managerId: "999" }),
  forgetLsaLogin: jest.fn(),
}));
jest.mock("@/lib/lsa/oauth", () => ({
  adsDeveloperToken: () => "dev",
  isLsaConfigured: () => true,
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaAutomationConfig: { findUnique: jest.fn() },
    lsaLead: { findMany: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
  },
}));

const db = prisma as unknown as {
  lsaAutomationConfig: { findUnique: jest.Mock };
  lsaLead: { findMany: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
};

// The real body Google returned on 2026-11-19.
const quotaBody = (scope = "DEVELOPER") =>
  JSON.stringify({
    error: {
      code: 429,
      message: "Resource has been exhausted (e.g. check quota).",
      status: "RESOURCE_EXHAUSTED",
      details: [
        {
          "@type": "type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure",
          errors: [
            {
              errorCode: { quotaError: "RESOURCE_EXHAUSTED" },
              message: "Too many requests. Retry in 17172 seconds.",
              details: {
                quotaErrorDetails: {
                  rateScope: scope,
                  rateName: "Number of operations for basic access",
                  retryDelay: "17172s",
                },
              },
            },
          ],
          requestId: "hG9jf3jBdS1P2-kRRpP6xA",
        },
      ],
    },
  });

const ok = (body = "{}") => ({ ok: true, status: 200, headers: new Headers(), text: async () => body, json: async () => JSON.parse(body) });
const throttled = (scope?: string) => ({ ok: false, status: 429, headers: new Headers(), text: async () => quotaBody(scope) });

const fetchMock = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  resetAdsQuotaPause();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("Ads quota pause", () => {
  it("posts ratings to the lead resource", async () => {
    fetchMock.mockResolvedValue(ok());
    await provideLeadFeedback("123-456-7890", "customers/1234567890/localServicesLeads/9", "GOOD");
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/customers\/1234567890\/localServicesLeads\/9:provideLeadFeedback$/);
  });

  it("GOOD sends surveySatisfied details (Google 400s without them)", async () => {
    fetchMock.mockResolvedValue(ok());
    await provideLeadFeedback("123", "customers/123/localServicesLeads/9", "GOOD", "Booked an estimate");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      resourceName: "customers/123/localServicesLeads/9",
      surveyAnswer: "SATISFIED",
      surveySatisfied: {
        surveySatisfiedReason: "OTHER_SATISFIED_REASON",
        otherReasonComment: "Booked an estimate",
      },
    });
  });

  it("a lead Google already rated counts as submitted, not an error", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      headers: new Headers(),
      text: async () =>
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            details: [{ errors: [{ errorCode: { resourceCountLimitExceededError: "RESOURCE_ALREADY_EXISTS" }, message: "The resource being created already exists." }] }],
          },
        }),
    });
    await expect(
      provideLeadFeedback("123", "customers/123/localServicesLeads/9", "GOOD")
    ).resolves.toEqual({ alreadyRated: true });
  });

  it("GOOD without a rationale still sends a comment", async () => {
    fetchMock.mockResolvedValue(ok());
    await provideLeadFeedback("123", "customers/123/localServicesLeads/9", "GOOD");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.surveySatisfied.otherReasonComment).toBe("Valid lead");
  });

  it("a DEVELOPER-scoped 429 pauses every Ads call, not just ratings", async () => {
    fetchMock.mockResolvedValue(throttled());
    await expect(searchLeads("111")).rejects.toBeInstanceOf(AdsQuotaPausedError);
    const until = adsQuotaPausedUntil();
    expect(until!.getTime() - Date.now()).toBeGreaterThan(17_000_000);

    await expect(provideLeadFeedback("222", "customers/222/localServicesLeads/3", "BAD")).rejects.toThrow(
      /Google Ads API limit reached/
    );
    await expect(searchLeads("333")).rejects.toBeInstanceOf(AdsQuotaPausedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("an ACCOUNT-scoped 429 pauses only that account", async () => {
    fetchMock.mockResolvedValueOnce(throttled("ACCOUNT"));
    await expect(searchLeads("111")).rejects.toBeInstanceOf(AdsQuotaPausedError);
    expect(adsQuotaPausedUntil("111")).not.toBeNull();
    expect(adsQuotaPausedUntil("222")).toBeNull();
    expect(adsQuotaPausedUntil()).toBeNull();
  });

  it("parses the retry delay and words the wait", () => {
    expect(parseRetryAfterSeconds(quotaBody())).toBe(17172);
    expect(parseRetryAfterSeconds('{"retryDelay": "30s"}')).toBe(30);
    expect(parseRetryAfterSeconds("nope")).toBeNull();
    const now = Date.now();
    expect(adsQuotaPausedMessage(new Date(now + 17172_000), now)).toMatch(/about 5 hours/);
    expect(adsQuotaPausedMessage(new Date(now + 10 * 60_000), now)).toMatch(/about 10 minutes/);
  });
});

describe("adsFailureInfo", () => {
  it("pulls the limit name, scope, retry delay and request id out of a 429", () => {
    expect(adsFailureInfo(429, quotaBody(), new Headers({ "request-id": "from-header" }))).toEqual({
      status: 429,
      requestId: "from-header",
      errorCode: "RESOURCE_EXHAUSTED",
      message: "Too many requests. Retry in 17172 seconds.",
      rateName: "Number of operations for basic access",
      rateScope: "DEVELOPER",
      retryDelay: "17172s",
    });
    expect(adsFailureInfo(429, quotaBody()).requestId).toBe("hG9jf3jBdS1P2-kRRpP6xA");
  });

  it("copes with a non-JSON body", () => {
    expect(adsFailureInfo(404, "<!DOCTYPE html>")).toMatchObject({ status: 404, message: "<!DOCTYPE html>" });
  });
});

describe("autoSubmitRatingsForCustomer throttle", () => {
  const lead = (id: string) => ({ id, googleLeadId: id, ratingProposal: "BAD", ratingRationale: "spam" });

  beforeEach(() => {
    db.lsaAutomationConfig.findUnique.mockResolvedValue({ autoRateAutoSubmit: true });
    db.lsaLead.updateMany.mockResolvedValue({ count: 1 });
    db.lsaLead.update.mockResolvedValue({});
  });

  it("takes at most AUTO_SUBMIT_PER_RUN leads per run", async () => {
    db.lsaLead.findMany.mockResolvedValue([lead("a")]);
    fetchMock.mockResolvedValue(ok());
    await autoSubmitRatingsForCustomer("1", { gapMs: 0 });
    expect(db.lsaLead.findMany.mock.calls[0][0].take).toBe(AUTO_SUBMIT_PER_RUN);
  });

  it("stops at the first 429 and releases that lead's claim", async () => {
    db.lsaLead.findMany.mockResolvedValue([lead("a"), lead("b"), lead("c")]);
    fetchMock.mockResolvedValue(throttled());
    const res = await autoSubmitRatingsForCustomer("1", { gapMs: 0 });
    expect(res).toEqual({ submitted: 0, failed: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.lsaLead.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { feedbackSubmitted: false, rating: null },
    });
  });

  it("does nothing while paused", async () => {
    fetchMock.mockResolvedValue(throttled());
    await searchLeads("1").catch(() => {});
    fetchMock.mockClear();
    const res = await autoSubmitRatingsForCustomer("1", { gapMs: 0 });
    expect(res).toEqual({ submitted: 0, failed: 0 });
    expect(db.lsaLead.findMany).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("submitRatingOnce", () => {
  const lead = { id: "L1", lsaCustomerId: "123", googleLeadId: "9" };

  it("claims the lead, sends once, and keeps it marked submitted", async () => {
    db.lsaLead.updateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValue(ok());
    await expect(submitRatingOnce(lead, "GOOD")).resolves.toEqual({ ok: true, alreadySubmitted: false });
    expect(db.lsaLead.updateMany).toHaveBeenCalledWith({
      where: { id: "L1", feedbackSubmitted: false },
      data: { feedbackSubmitted: true, rating: "GOOD" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.lsaLead.update).not.toHaveBeenCalled();
  });

  it("an already-submitted lead never calls Google again", async () => {
    db.lsaLead.updateMany.mockResolvedValue({ count: 0 });
    await expect(submitRatingOnce(lead, "GOOD")).resolves.toEqual({ ok: true, alreadySubmitted: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a rejected rating releases the claim so it can be retried", async () => {
    db.lsaLead.updateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValue({ ok: false, status: 400, headers: new Headers(), text: async () => "{}" });
    const res = await submitRatingOnce(lead, "BAD", "spam");
    expect(res).toHaveProperty("error");
    expect(db.lsaLead.update).toHaveBeenCalledWith({
      where: { id: "L1" },
      data: { feedbackSubmitted: false, rating: null },
    });
  });
});
