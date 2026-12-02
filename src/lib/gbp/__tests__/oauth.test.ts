/**
 * @jest-environment node
 */
// GBP has no server-setting login (Task B0). isGbpConfigured asks about one
// agency's login (given directly, via a client, or via a location); there is no
// default agency. isGbpSetUp is the team-wide "sign-in is set up here" check.
jest.mock("@/lib/agencies/sign-in-links", () => ({ hasWorkingGoogle: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ agencyForGbpLocation: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findUnique: jest.fn() } } }));

import prisma from "@/lib/prisma";
import { agencyForGbpLocation } from "@/lib/agencies/google";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { isGbpConfigured, isGbpSetUp } from "@/lib/gbp/oauth";

const working = hasWorkingGoogle as jest.Mock;
const OLD = process.env;

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...OLD, PLATFORM_GOOGLE_CLIENT_ID: "plat-id", PLATFORM_GOOGLE_CLIENT_SECRET: "plat-secret" };
  working.mockResolvedValue(true);
});
afterAll(() => {
  process.env = OLD;
});

it("asks the given agency", async () => {
  expect(await isGbpConfigured({ agencyId: "agency_b" })).toBe(true);
  expect(working).toHaveBeenLastCalledWith("agency_b", "GOOGLE_GBP");
});

it("a client's check asks its own agency", async () => {
  (prisma.clientAccount.findUnique as jest.Mock).mockResolvedValue({ agencyId: "agency_b" });
  await isGbpConfigured({ clientAccountId: "c1" });
  expect(working).toHaveBeenLastCalledWith("agency_b", "GOOGLE_GBP");
});

it("an unknown client is not configured", async () => {
  (prisma.clientAccount.findUnique as jest.Mock).mockResolvedValue(null);
  expect(await isGbpConfigured({ clientAccountId: "nope" })).toBe(false);
  expect(working).not.toHaveBeenCalled();
});

it("a location asks the agency of the client listing it, else the house agency", async () => {
  (agencyForGbpLocation as jest.Mock).mockResolvedValueOnce("agency_b").mockResolvedValueOnce(null);
  await isGbpConfigured({ locationName: "accounts/1/locations/9" });
  expect(working).toHaveBeenLastCalledWith("agency_b", "GOOGLE_GBP");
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
