/**
 * @jest-environment node
 */
jest.mock("@/lib/gbp/oauth", () => ({ getGbpAccessToken: jest.fn(async () => "house-token") }));
jest.mock("@/lib/agencies/google", () => ({
  agencyForGbpLocation: jest.fn(async () => null),
  getAgencyGoogleToken: jest.fn(async () => "agency-token"),
  dropAgencyGoogleToken: jest.fn(),
}));

import { AgencyConnectionError } from "@/lib/agencies/connections";
import { agencyForGbpLocation, getAgencyGoogleToken } from "@/lib/agencies/google";
import { getGbpAccessToken } from "@/lib/gbp/oauth";
import { batchGetReviews, deleteLocalPost, listLocations, replyToReview } from "../api";

const agencyFor = agencyForGbpLocation as jest.Mock;
const agencyToken = getAgencyGoogleToken as jest.Mock;
const houseToken = getGbpAccessToken as jest.Mock;
const fetchMock = jest.fn();

function fetchHeaders(call = 0) {
  return fetchMock.mock.calls[call][1].headers as Record<string, string>;
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}), text: async () => "" });
  global.fetch = fetchMock as unknown as typeof fetch;
  agencyFor.mockResolvedValue(null);
  agencyToken.mockResolvedValue("agency-token");
});

it("a call on a white-label location uses the agency's token", async () => {
  agencyFor.mockResolvedValue("a1");
  await replyToReview("accounts/1/locations/9", "r1", "thanks");
  expect(agencyFor).toHaveBeenCalledWith(expect.stringContaining("locations/9"));
  expect(agencyToken).toHaveBeenCalledWith("a1", "GOOGLE_GBP");
  expect(fetchHeaders().Authorization).toBe("Bearer agency-token");
  expect(houseToken).not.toHaveBeenCalled();
});

it("a white-label location with no working login fails and never uses our token", async () => {
  agencyFor.mockResolvedValue("a1");
  agencyToken.mockRejectedValue(new AgencyConnectionError("GOOGLE_GBP", "K"));
  await expect(replyToReview("accounts/1/locations/9", "r1", "x")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(houseToken).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a house location uses our token", async () => {
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(fetchHeaders().Authorization).toBe("Bearer house-token");
  expect(agencyToken).not.toHaveBeenCalled();
});

it("a post name on a white-label location uses the agency's token", async () => {
  agencyFor.mockResolvedValue("a1");
  await deleteLocalPost("accounts/1/locations/9/localPosts/5");
  expect(fetchHeaders().Authorization).toBe("Bearer agency-token");
});

it("batchGetReviews picks the login from its location names", async () => {
  agencyFor.mockResolvedValue("a1");
  await batchGetReviews("accounts/1", ["accounts/1/locations/9"]);
  expect(agencyFor).toHaveBeenCalledWith("accounts/1/locations/9");
  expect(fetchHeaders().Authorization).toBe("Bearer agency-token");
});

it("listLocations caches per agency", async () => {
  const accounts = (name: string) => ({
    ok: true,
    status: 200,
    json: async () => ({ accounts: [{ name }] }),
  });
  const locs = (id: string) => ({
    ok: true,
    status: 200,
    json: async () => ({ locations: [{ name: `locations/${id}`, title: id }] }),
  });
  fetchMock
    .mockResolvedValueOnce(accounts("accounts/A"))
    .mockResolvedValueOnce(locs("1"))
    .mockResolvedValueOnce(accounts("accounts/B"))
    .mockResolvedValueOnce(locs("2"));
  const a = await listLocations(true, "a1");
  const b = await listLocations(true, "a2");
  expect(a[0].name).toBe("accounts/A/locations/1");
  expect(b[0].name).toBe("accounts/B/locations/2");
  expect(agencyToken).toHaveBeenCalledWith("a1", "GOOGLE_GBP");
  expect(agencyToken).toHaveBeenCalledWith("a2", "GOOGLE_GBP");

  const calls = fetchMock.mock.calls.length;
  expect(await listLocations(false, "a1")).toEqual(a);
  expect(fetchMock.mock.calls.length).toBe(calls);
});
