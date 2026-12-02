/**
 * @jest-environment node
 */
// GBP has no server-setting login (Task B0): "configured" means the agency
// (Magnet by default) has a working GBP login, its own or the grey account.
jest.mock("@/lib/agencies/sign-in-links", () => ({ hasWorkingGoogle: jest.fn() }));

import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { isGbpConfigured } from "@/lib/gbp/oauth";

const working = hasWorkingGoogle as jest.Mock;
const OLD = process.env;

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...OLD, PLATFORM_GOOGLE_CLIENT_ID: "plat-id", PLATFORM_GOOGLE_CLIENT_SECRET: "plat-secret" };
});
afterAll(() => {
  process.env = OLD;
});

it("asks the house agency by default, and the given agency otherwise", async () => {
  working.mockResolvedValue(true);
  expect(await isGbpConfigured()).toBe(true);
  expect(working).toHaveBeenLastCalledWith("agency_magnet", "GOOGLE_GBP");
  expect(await isGbpConfigured("agency_b")).toBe(true);
  expect(working).toHaveBeenLastCalledWith("agency_b", "GOOGLE_GBP");
});

it("is false when the agency has no working login", async () => {
  working.mockResolvedValue(false);
  expect(await isGbpConfigured()).toBe(false);
});

it("ignores the removed GOOGLE_GBP_* env login, and is false without the platform client", async () => {
  process.env.GOOGLE_GBP_CLIENT_ID = "id";
  process.env.GOOGLE_GBP_CLIENT_SECRET = "sec";
  process.env.GOOGLE_GBP_REFRESH_TOKEN = "ref";
  delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
  working.mockResolvedValue(true);
  expect(await isGbpConfigured()).toBe(false);
});
