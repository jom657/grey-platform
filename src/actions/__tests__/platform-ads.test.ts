/**
 * @jest-environment node
 */
// The grey Ads manager form (Settings → Agencies, platform account card): ADMIN only.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/platform/google", () => ({ savePlatformAdsManager: jest.fn() }));

import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { savePlatformAdsManager } from "@/lib/platform/google";
import { savePlatformAdsManagerAction } from "@/actions/platform-ads";

const findUser = (prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique;

beforeEach(() => jest.clearAllMocks());

it.each(["MANAGER", "MEMBER", "CLIENT", "AGENCY"])("refuses %s", async (role) => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "B5_u" } });
  findUser.mockResolvedValue({ role });
  expect(await savePlatformAdsManagerAction("5550001111")).toEqual({ ok: false, error: expect.any(String) });
  expect(savePlatformAdsManager).not.toHaveBeenCalled();
});

it("refuses without a team session", async () => {
  (auth as jest.Mock).mockResolvedValue(null);
  expect((await savePlatformAdsManagerAction("5550001111")).ok).toBe(false);
  expect(savePlatformAdsManager).not.toHaveBeenCalled();
});

it("saves for an ADMIN", async () => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "B5_u" } });
  findUser.mockResolvedValue({ role: "ADMIN" });
  expect(await savePlatformAdsManagerAction("555-000-1111")).toEqual({ ok: true });
  expect(savePlatformAdsManager).toHaveBeenCalledWith("555-000-1111");
});
