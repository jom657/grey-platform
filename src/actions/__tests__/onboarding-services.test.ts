/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, clientAccount: { findUnique: jest.fn(), update: jest.fn() } },
}));

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { setServiceUnused } from "../onboarding-services";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const role = (r: string) => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  p.user.findUnique.mockResolvedValue({ role: r });
};

beforeEach(() => {
  jest.clearAllMocks();
  p.clientAccount.findUnique.mockResolvedValue({ id: "c1", unusedServices: ["LSA"] });
});

it("refuses MEMBER", async () => {
  role("MEMBER");
  expect(await setServiceUnused("c1", "GOOGLE_ADS", true)).toMatchObject({ ok: false });
  expect(p.clientAccount.update).not.toHaveBeenCalled();
});

it("refuses CLIENT and signed-out callers", async () => {
  role("CLIENT");
  expect((await setServiceUnused("c1", "LSA", true)).ok).toBe(false);
  (auth as jest.Mock).mockResolvedValue(null);
  expect((await setServiceUnused("c1", "LSA", true)).ok).toBe(false);
  expect(p.clientAccount.update).not.toHaveBeenCalled();
});

it("refuses a service other than GOOGLE_ADS or LSA", async () => {
  role("ADMIN");
  expect(await setServiceUnused("c1", "GOOGLE_GA" as never, true)).toMatchObject({ ok: false });
  expect(await setServiceUnused("", "LSA", true)).toMatchObject({ ok: false });
  expect(p.clientAccount.update).not.toHaveBeenCalled();
});

it("ADMIN and MANAGER add a service without duplicates and revalidate", async () => {
  for (const r of ["ADMIN", "MANAGER"]) {
    role(r);
    expect(await setServiceUnused("c1", "GOOGLE_ADS", true)).toEqual({ ok: true });
  }
  expect(p.clientAccount.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { unusedServices: ["LSA", "GOOGLE_ADS"] } });
  expect(revalidatePath).toHaveBeenCalledWith("/health/onboarding");
});

it("removes a service when unused is false, and reports an unknown client", async () => {
  role("ADMIN");
  await setServiceUnused("c1", "LSA", false);
  expect(p.clientAccount.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { unusedServices: [] } });
  p.clientAccount.findUnique.mockResolvedValue(null);
  expect(await setServiceUnused("nope", "LSA", true)).toMatchObject({ ok: false });
});
