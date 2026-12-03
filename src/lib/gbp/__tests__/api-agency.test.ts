/**
 * @jest-environment node
 */
// Every GBP call on a location resolves the client that lists it (ClientDataSourceId)
// and that client's login (resolveClientLogin: own → agency's → grey), Magnet's
// clients included (B3). Team-wide listings run on an agency's login; a location on
// no client is team work on the house agency's. There is no server-setting login.
jest.mock("@/lib/agencies/google", () => ({
  getAgencyGoogleToken: jest.fn(async () => "agency-token"),
  dropAgencyGoogleToken: jest.fn(),
}));
jest.mock("@/lib/platform/data-source-ids", () => ({ ownerOfExternalId: jest.fn(async () => null) }));
jest.mock("@/lib/platform/client-login", () => {
  class ClientLoginError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return {
    ClientLoginError,
    resolveClientLogin: jest.fn(),
    forgetClientLogin: jest.fn(async () => {}),
    accessTokenOf: (l: { token: string }) => l.token,
  };
});

import { dropAgencyGoogleToken, getAgencyGoogleToken } from "@/lib/agencies/google";
import { ClientLoginError, forgetClientLogin, resolveClientLogin } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { batchGetReviews, deleteLocalPost, listClientLocations, listLocations, replyToReview } from "../api";

const owner = ownerOfExternalId as jest.Mock;
const resolve = resolveClientLogin as jest.Mock;
const agencyToken = getAgencyGoogleToken as jest.Mock;
const fetchMock = jest.fn();

function fetchHeaders(call = 0) {
  return fetchMock.mock.calls[call][1].headers as Record<string, string>;
}
const on = (clientAccountId: string, agencyId: string) => owner.mockResolvedValue({ clientAccountId, agencyId });

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}), text: async () => "" });
  global.fetch = fetchMock as unknown as typeof fetch;
  owner.mockResolvedValue(null);
  agencyToken.mockResolvedValue("agency-token");
  resolve.mockImplementation(async (clientAccountId: string) => ({ token: `${clientAccountId}-token`, credentialKey: "AGENCY:x" }));
});

it("a location on agency B's client uses that client's resolved login", async () => {
  on("c_b", "agency_b");
  await replyToReview("accounts/1/locations/9", "r1", "thanks");
  expect(owner).toHaveBeenCalledWith("GOOGLE_GBP", expect.stringContaining("locations/9"));
  expect(resolve).toHaveBeenCalledWith("c_b", "GOOGLE_GBP");
  expect(fetchHeaders().Authorization).toBe("Bearer c_b-token");
  expect(agencyToken).not.toHaveBeenCalled();
});

it("a location on a Magnet client uses Magnet's client's resolved login, like any agency's", async () => {
  on("c_magnet", "agency_magnet");
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(resolve).toHaveBeenCalledWith("c_magnet", "GOOGLE_GBP");
  expect(fetchHeaders().Authorization).toBe("Bearer c_magnet-token");
});

it("no usable login (BROKEN, none, feature off): refused, nothing is sent, no other login is tried", async () => {
  on("c_b", "agency_b");
  resolve.mockRejectedValue(new ClientLoginError("broken", "GOOGLE_GBP"));
  await expect(replyToReview("accounts/1/locations/9", "r1", "x")).rejects.toBeInstanceOf(ClientLoginError);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(agencyToken).not.toHaveBeenCalled();
});

it("a location on no client runs on the house agency's login (never a server-setting one)", async () => {
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(resolve).not.toHaveBeenCalled();
  expect(agencyToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GBP");
});

it("a 401 forgets the client's tokens and refreshes once", async () => {
  on("c_b", "agency_b");
  fetchMock
    .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}), text: async () => "expired" })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}), text: async () => "" });
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(forgetClientLogin).toHaveBeenCalledWith("c_b", "GOOGLE_GBP");
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("a 401 on house work drops the house agency's token", async () => {
  fetchMock
    .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}), text: async () => "expired" })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}), text: async () => "" });
  await replyToReview("accounts/1/locations/9", "r1", "x");
  expect(dropAgencyGoogleToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_GBP");
});

it("a post name resolves by its location", async () => {
  on("c_b", "agency_b");
  await deleteLocalPost("accounts/1/locations/9/localPosts/5");
  expect(owner).toHaveBeenCalledWith("GOOGLE_GBP", "locations/9");
  expect(fetchHeaders().Authorization).toBe("Bearer c_b-token");
});

it("batchGetReviews picks the login from its location names", async () => {
  on("c_b", "agency_b");
  await batchGetReviews("accounts/1", ["accounts/1/locations/9"]);
  expect(owner).toHaveBeenCalledWith("GOOGLE_GBP", "accounts/1/locations/9");
  expect(fetchHeaders().Authorization).toBe("Bearer c_b-token");
});

const accounts = (name: string) => ({ ok: true, status: 200, json: async () => ({ accounts: [{ name }] }) });
const locs = (id: string) => ({ ok: true, status: 200, json: async () => ({ locations: [{ name: `locations/${id}`, title: id }] }) });

it("listLocations caches per agency", async () => {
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

it("listClientLocations lists with the client's login, cached per Google user (credentialKey)", async () => {
  resolve.mockImplementation(async (clientAccountId: string) => ({ token: `${clientAccountId}-token`, credentialKey: "GREY:pc1" }));
  fetchMock.mockResolvedValueOnce(accounts("accounts/G")).mockResolvedValueOnce(locs("5"));
  const first = await listClientLocations("c_b", true);
  expect(first[0].name).toBe("accounts/G/locations/5");
  expect(fetchHeaders().Authorization).toBe("Bearer c_b-token");
  // Another client on the same grey login reuses the listing.
  const calls = fetchMock.mock.calls.length;
  expect(await listClientLocations("c_b2")).toEqual(first);
  expect(fetchMock.mock.calls.length).toBe(calls);
});
