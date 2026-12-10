/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/google", () => ({ getAgencyGoogleToken: jest.fn(), dropAgencyGoogleToken: jest.fn() }));
jest.mock("@/lib/platform/data-source-ids", () => ({ ownerOfExternalId: jest.fn(async () => null) }));
jest.mock("@/lib/platform/outbound", () => ({ assertOutboundAllowed: jest.fn() }));
jest.mock("@/lib/platform/client-login", () => ({
  resolveClientLogin: jest.fn(async () => ({ token: "tok", credentialKey: "AGENCY:x" })),
  forgetClientLogin: jest.fn(async () => {}),
  accessTokenOf: (l: { token: string }) => l.token,
}));

import { resolveClientLogin } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { getLocationAttributes, getLocationProfile, listLocalPosts, listMedia, listRecentReviews } from "../api";
import { parseLocalPost, parseLocationProfile } from "../parse";

const fetchMock = jest.fn();
const fetchUrls = () => fetchMock.mock.calls.map((c) => c[0] as string);
const fetchJson = (json: unknown) => fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => json, text: async () => "" });

const REVIEW = { reviewId: "r1", reviewer: { displayName: "J" }, starRating: "FIVE", comment: "ok", createTime: "t" };
const RAW_PROFILE = {
  title: "Acme Roofing",
  categories: { primaryCategory: { displayName: "Roofing contractor" }, additionalCategories: [{ displayName: "Gutter service" }] },
  phoneNumbers: { primaryPhone: "555-0100" },
  websiteUri: "https://acme.test",
  storefrontAddress: { addressLines: ["1 Main St"], locality: "Springfield", administrativeArea: "IL" },
  serviceArea: { places: { placeInfos: [{ placeName: "Springfield, IL" }] } },
  regularHours: { periods: [{ openDay: "MONDAY", openTime: { hours: 8 }, closeDay: "MONDAY", closeTime: { hours: 17 } }] },
  specialHours: {
    specialHourPeriods: [
      { startDate: { year: 2026, month: 12, day: 25 }, closed: true },
      { startDate: { year: 2026, month: 12, day: 24 }, openTime: { hours: 9, minutes: 30 }, closeTime: { hours: 13 } },
    ],
  },
  profile: { description: "We roof." },
  openInfo: { status: "OPEN" },
  metadata: { mapsUri: "https://maps.test/x" },
};

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  fetchJson({});
  global.fetch = fetchMock as unknown as typeof fetch;
});

it("getLocationProfile uses the client's own resolved login, never the house agency", async () => {
  fetchJson(RAW_PROFILE);
  await getLocationProfile("cB1", "123");
  expect(resolveClientLogin).toHaveBeenCalledWith("cB1", "GOOGLE_GBP");
  expect(ownerOfExternalId).not.toHaveBeenCalled();
  expect(fetchUrls()[0]).toMatch(/mybusinessbusinessinformation\.googleapis\.com\/v1\/locations\/123\?readMask=.*categories.*regularHours/);
});

it("getLocationAttributes maps the attribute list", async () => {
  fetchJson({ attributes: [{ name: "attributes/wi_fi", values: ["free"] }] });
  expect(await getLocationAttributes("cB1", "123")).toEqual([{ name: "attributes/wi_fi", values: ["free"] }]);
  expect(fetchUrls()[0]).toContain("/v1/locations/123/attributes");
});

it("listRecentReviews returns the average and total from the same page", async () => {
  fetchJson({ reviews: [REVIEW], averageRating: 4.6, totalReviewCount: 87 });
  expect(await listRecentReviews("cB1", "accounts/1/locations/123", 20)).toMatchObject({
    averageRating: 4.6,
    totalReviewCount: 87,
    reviews: [{ reviewId: "r1" }],
  });
  expect(fetchUrls()[0]).toContain("/v4/accounts/1/locations/123/reviews?pageSize=20&orderBy=updateTime+desc");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("listRecentReviews and listLocalPosts cap the page size", async () => {
  fetchJson({});
  await listRecentReviews("cB1", "accounts/1/locations/123", 500);
  await listLocalPosts("cB1", "accounts/1/locations/123", 500);
  expect(fetchUrls()[0]).toContain("pageSize=50");
  expect(fetchUrls()[1]).toContain("pageSize=20");
});

it("listLocalPosts parses posts", async () => {
  fetchJson({ localPosts: [{ name: "n", summary: "hi", topicType: "STANDARD", state: "LIVE", callToAction: { actionType: "CALL" } }] });
  expect(await listLocalPosts("cB1", "accounts/1/locations/123", 5)).toEqual([
    { name: "n", summary: "hi", topicType: "STANDARD", state: "LIVE", createTime: null, searchUrl: null, callToAction: { actionType: "CALL", url: null } },
  ]);
});

it("listMedia can use a client's login", async () => {
  await listMedia("accounts/1/locations/123", "cB1");
  expect(resolveClientLogin).toHaveBeenCalledWith("cB1", "GOOGLE_GBP");
  expect(ownerOfExternalId).not.toHaveBeenCalled();
});

it("reads never call the outbound guard", async () => {
  await Promise.all([
    getLocationProfile("cB1", "123"),
    getLocationAttributes("cB1", "123"),
    listLocalPosts("cB1", "accounts/1/locations/123", 5),
    listRecentReviews("cB1", "accounts/1/locations/123", 5),
    listMedia("accounts/1/locations/123", "cB1"),
  ]);
  expect(assertOutboundAllowed).not.toHaveBeenCalled();
});

it("parseLocationProfile maps hours, categories and address", () => {
  expect(parseLocationProfile(RAW_PROFILE)).toMatchObject({
    title: "Acme Roofing",
    primaryCategory: "Roofing contractor",
    additionalCategories: ["Gutter service"],
    address: "1 Main St, Springfield, IL",
    serviceArea: ["Springfield, IL"],
    regularHours: [{ day: "MONDAY", open: "08:00", close: "17:00" }],
    specialHours: [{ date: "2026-12-25", closed: true }, { date: "2026-12-24", closed: false, open: "09:30", close: "13:00" }],
    description: "We roof.",
    openStatus: "OPEN",
  });
});

it("parseLocalPost tolerates an empty post", () => {
  expect(parseLocalPost({})).toMatchObject({ name: "", summary: null, callToAction: null });
});
