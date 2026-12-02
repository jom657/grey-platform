/**
 * @jest-environment node
 */
// GBP has no server-setting login (Task B0). isGbpConfigured asks about one
// scope; there is no default agency. A client (or the client listing a location
// in ClientDataSourceId) runs the per-client resolver's walk (B3); an agency asks
// its own login or grey. isGbpSetUp is the team-wide "sign-in is set up here" check.
jest.mock("@/lib/agencies/sign-in-links", () => ({ hasWorkingGoogle: jest.fn() }));
jest.mock("@/lib/platform/data-source-ids", () => ({ ownerOfExternalId: jest.fn() }));
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogin: jest.fn() }));

import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { checkClientLogin } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { isGbpConfigured, isGbpSetUp } from "@/lib/gbp/oauth";

const working = hasWorkingGoogle as jest.Mock;
const check = checkClientLogin as jest.Mock;
const owner = ownerOfExternalId as jest.Mock;
const OLD = process.env;

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...OLD, PLATFORM_GOOGLE_CLIENT_ID: "plat-id", PLATFORM_GOOGLE_CLIENT_SECRET: "plat-secret" };
  working.mockResolvedValue(true);
  check.mockResolvedValue({ ok: true, kind: "AGENCY" });
});
afterAll(() => {
  process.env = OLD;
});

it("asks the given agency", async () => {
  expect(await isGbpConfigured({ agencyId: "agency_b" })).toBe(true);
  expect(working).toHaveBeenLastCalledWith("agency_b", "GOOGLE_GBP");
});

it("a client's check runs the per-client resolver's walk", async () => {
  expect(await isGbpConfigured({ clientAccountId: "c1" })).toBe(true);
  expect(check).toHaveBeenLastCalledWith("c1", "GOOGLE_GBP");
  expect(working).not.toHaveBeenCalled();
});

it.each(["not_connected", "broken", "feature_off"])("a client whose walk fails (%s) is not configured", async (code) => {
  check.mockResolvedValue({ ok: false, code });
  expect(await isGbpConfigured({ clientAccountId: "c1" })).toBe(false);
});

it("a location asks the client listing it (ClientDataSourceId), else the house agency", async () => {
  owner.mockResolvedValueOnce({ clientAccountId: "c_b", agencyId: "agency_b" }).mockResolvedValueOnce(null);
  await isGbpConfigured({ locationName: "accounts/1/locations/9" });
  expect(owner).toHaveBeenCalledWith("GOOGLE_GBP", "accounts/1/locations/9");
  expect(check).toHaveBeenLastCalledWith("c_b", "GOOGLE_GBP");
  await isGbpConfigured({ locationName: "accounts/1/locations/10" });
  expect(working).toHaveBeenLastCalledWith("agency_magnet", "GOOGLE_GBP");
});

it("is false when the agency has no working login", async () => {
  working.mockResolvedValue(false);
  expect(await isGbpConfigured({ agencyId: "agency_b" })).toBe(false);
});

it("ignores the removed GOOGLE_GBP_* env login; nothing works without the platform client", async () => {
  process.env.GOOGLE_GBP_CLIENT_ID = "id";
  process.env.GOOGLE_GBP_CLIENT_SECRET = "sec";
  process.env.GOOGLE_GBP_REFRESH_TOKEN = "ref";
  delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
  expect(isGbpSetUp()).toBe(false);
  expect(await isGbpConfigured({ agencyId: "agency_magnet" })).toBe(false);
});
