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
import { getCategories, getLocationAttributes, getLocationProfile, listLocalPosts, listMedia, listRecentReviews } from "../api";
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

const RAW_PROFILE_FULL = {
  ...RAW_PROFILE,
  languageCode: "en",
  storefrontAddress: { addressLines: ["1 Main St"], locality: "Springfield", administrativeArea: "IL", regionCode: "US" },
  categories: {
    primaryCategory: { name: "categories/gcid:roofing_contractor", displayName: "Roofing contractor" },
    additionalCategories: [{ name: "categories/gcid:gutter_cleaning_service", displayName: "Gutter cleaning service" }],
  },
  regularHours: {
    periods: [
      { openDay: "MONDAY", openTime: { hours: 8 }, closeDay: "MONDAY", closeTime: { hours: 12 } },
      { openDay: "MONDAY", openTime: { hours: 13 }, closeDay: "MONDAY", closeTime: { hours: 17 } },
      { openDay: "FRIDAY", openTime: { hours: 18 }, closeDay: "SATURDAY", closeTime: { hours: 2 } },
    ],
  },
  specialHours: { specialHourPeriods: [{ startDate: { year: 2026, month: 12, day: 24 }, endDate: { year: 2026, month: 12, day: 26 }, closed: true }] },
  serviceItems: [
    { structuredServiceItem: { serviceTypeId: "job_type_id:roof_repair", description: "Leaks fixed fast" } },
    { freeFormServiceItem: { category: "categories/gcid:roofing_contractor", label: { displayName: "Skylight install" } } },
    { price: { currencyCode: "USD", units: "5" } },
  ],
  metadata: { mapsUri: "https://maps.test/x", canModifyServiceList: true, hasPendingEdits: false },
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

it("profile read asks for serviceItems and languageCode", async () => {
  fetchJson(RAW_PROFILE);
  await getLocationProfile("cB1", "123");
  expect(fetchUrls()[0]).toMatch(/readMask=.*serviceItems.*languageCode|readMask=.*languageCode.*serviceItems/);
});

it("parseLocationProfile keeps category ids, services, split and overnight hours", () => {
  const p = parseLocationProfile(RAW_PROFILE_FULL);
  expect(p.primaryCategoryId).toBe("categories/gcid:roofing_contractor");
  expect(p.additionalCategoryIds).toEqual(["categories/gcid:gutter_cleaning_service"]);
  expect(p.regionCode).toBe("US");
  expect(p.languageCode).toBe("en");
  expect(p.services).toEqual([
    { kind: "structured", serviceTypeId: "job_type_id:roof_repair", name: null, description: "Leaks fixed fast", price: null },
    { kind: "freeform", categoryId: "categories/gcid:roofing_contractor", name: "Skylight install", description: null, price: null },
  ]);
  expect(p.regularHours.filter((h) => h.day === "MONDAY")).toHaveLength(2);
  expect(p.regularHours.find((h) => h.day === "MONDAY")).not.toHaveProperty("closeDay");
  expect(p.regularHours.find((h) => h.day === "FRIDAY")).toMatchObject({ closeDay: "SATURDAY" });
  expect(p.specialHours).toEqual([{ date: "2026-12-24", endDate: "2026-12-26", closed: true }]);
  expect(p.canModifyServiceList).toBe(true);
  expect(p.hasPendingEdits).toBe(false);
});

it("parseLocationProfile keeps a service price and defaults the new fields", () => {
  const p = parseLocationProfile({ serviceItems: [{ structuredServiceItem: { serviceTypeId: "x" }, price: { currencyCode: "USD", units: "50", nanos: 5 } }] });
  expect(p.services[0]).toMatchObject({ price: { currencyCode: "USD", units: "50", nanos: 5 } });
  expect(p).toMatchObject({ primaryCategoryId: null, additionalCategoryIds: [], regionCode: null, canModifyServiceList: null, hasPendingEdits: false });
});

it("getCategories reads FULL view with the client login and no outbound guard", async () => {
  fetchJson({
    categories: [
      { name: "categories/gcid:b", displayName: "B" },
      { name: "categories/gcid:roofing_contractor", displayName: "Roofing contractor", serviceTypes: [{ serviceTypeId: "job_type_id:roof_repair", displayName: "Roof repair" }] },
    ],
  });
  expect(await getCategories("cB1", ["categories/gcid:roofing_contractor", "categories/gcid:b", "categories/gcid:unknown"], "US", "en")).toEqual([
    { id: "categories/gcid:roofing_contractor", name: "Roofing contractor", serviceTypes: [{ serviceTypeId: "job_type_id:roof_repair", name: "Roof repair" }] },
    { id: "categories/gcid:b", name: "B", serviceTypes: [] },
  ]);
  expect(fetchUrls()[0]).toMatch(/categories:batchGet\?.*view=FULL/);
  expect(fetchUrls()[0]).toContain("regionCode=US");
  expect(resolveClientLogin).toHaveBeenCalledWith("cB1", "GOOGLE_GBP");
  expect(assertOutboundAllowed).not.toHaveBeenCalled();
});

it("getCategories makes no call for no ids and refuses more than 10", async () => {
  expect(await getCategories("cB1", [], "US", "en")).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
  await expect(getCategories("cB1", Array.from({ length: 11 }, (_, i) => `c${i}`), "US", "en")).rejects.toThrow(/at most 10/);
});
