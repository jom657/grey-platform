/**
 * @jest-environment node
 */
// Every GBP call resolves its location's agency's login (Task B0): Magnet's
// locations use Magnet's own agency login, and there is no server-setting login.
jest.mock("@/lib/agencies/google", () => ({
  agencyForGbpLocation: jest.fn(async () => null),
  getAgencyGoogleToken: jest.fn(async () => "agency-token"),
  dropAgencyGoogleToken: jest.fn(),
}));

import { AgencyConnectionError } from "@/lib/agencies/connections";
import { agencyForGbpLocation, getAgencyGoogleToken } from "@/lib/agencies/google";
import { batchGetReviews, deleteLocalPost, listLocations, replyToReview } from "../api";

const agencyFor = agencyForGbpLocation as jest.Mock;
const agencyToken = getAgencyGoogleToken as jest.Mock;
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
});

it("a white-label location with no working login fails and never uses our token", async () => {
  agencyFor.mockResolvedValue("a1");
  agencyToken.mockRejectedValue(new AgencyConnectionError("GOOGLE_GBP", "K"));
  await expect(replyToReview("accounts/1/locations/9", "r1", "x")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(agencyToken).toHaveBeenCalledTimes(1);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a Magnet client's location uses Magnet's own agency login", async () => {
  agencyFor.mockResolvedValue("agency_magnet");
  agencyToken.mockImplementation(async (id: string) => `${id}-token`);
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(agencyToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GBP");
  expect(fetchHeaders().Authorization).toBe("Bearer agency_magnet-token");
});

it("a location on no client runs on the house agency's login (never a server-setting one)", async () => {
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(agencyToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GBP");
});

it("Magnet with no working GBP login fails; nothing is sent", async () => {
  agencyFor.mockResolvedValue("agency_magnet");
  agencyToken.mockRejectedValue(new AgencyConnectionError("GOOGLE_GBP", "Magnet"));
  await expect(replyToReview("accounts/1/locations/9", "r1", "x")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a 401 refreshes once for any agency, Magnet included", async () => {
  const { dropAgencyGoogleToken } = jest.requireMock("@/lib/agencies/google") as { dropAgencyGoogleToken: jest.Mock };
  agencyFor.mockResolvedValue("agency_magnet");
  fetchMock
    .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}), text: async () => "expired" })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}), text: async () => "" });
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(dropAgencyGoogleToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GBP");
  expect(fetchMock).toHaveBeenCalledTimes(2);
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
