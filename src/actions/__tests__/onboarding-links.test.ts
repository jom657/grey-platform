/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agencies/link-matching", () => ({
  LINK_SERVICES: ["GOOGLE_GSC", "GOOGLE_GA"],
  proposeAccountLinks: jest.fn(),
  applyAccountLinks: jest.fn(),
}));

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { applyAccountLinks, proposeAccountLinks } from "@/lib/agencies/link-matching";
import { findMatchingAccounts, linkMatchingAccounts } from "../onboarding-links";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const propose = proposeAccountLinks as jest.Mock;
const apply = applyAccountLinks as jest.Mock;
const role = (r: string) => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  p.user.findUnique.mockResolvedValue({ role: r });
};
const pick = { clientId: "c1", service: "GOOGLE_GSC" as const, id: "https://acme.com/" };

beforeEach(() => {
  jest.clearAllMocks();
  p.agency.findUnique.mockResolvedValue({ id: "a1" });
  propose.mockResolvedValue({ proposals: [], sharedSite: 0, noLogin: 0, errors: [] });
  apply.mockResolvedValue({ linked: 1, failed: [], skipped: 0 });
});

it("refuses MEMBER, AGENCY and signed-out callers on both actions", async () => {
  for (const r of ["MEMBER", "AGENCY", "CLIENT"]) {
    role(r);
    expect((await findMatchingAccounts("a1")).ok).toBe(false);
    expect((await linkMatchingAccounts("a1", [pick])).ok).toBe(false);
  }
  (auth as jest.Mock).mockResolvedValue(null);
  expect((await findMatchingAccounts("a1")).ok).toBe(false);
  expect((await linkMatchingAccounts("a1", [pick])).ok).toBe(false);
  expect(propose).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

it("refuses an unknown agency", async () => {
  role("ADMIN");
  p.agency.findUnique.mockResolvedValue(null);
  expect(await findMatchingAccounts("nope")).toEqual({ ok: false, error: "Agency not found" });
  expect(await linkMatchingAccounts("nope", [pick])).toEqual({ ok: false, error: "Agency not found" });
});

it("returns the matches for a manager", async () => {
  role("MANAGER");
  expect(await findMatchingAccounts("a1")).toEqual({ ok: true, proposals: [], sharedSite: 0, noLogin: 0, errors: [] });
  expect(propose).toHaveBeenCalledWith("a1");
});

it("passes only well-formed picks for the two services, then refreshes the page", async () => {
  role("ADMIN");
  const res = await linkMatchingAccounts("a1", [
    pick,
    { clientId: "c1", service: "GOOGLE_GBP", id: "123" },
    { clientId: "", service: "GOOGLE_GA", id: "1" },
    { clientId: "c2", service: "GOOGLE_GA", id: 5 },
    null,
  ] as never);
  expect(apply).toHaveBeenCalledWith("a1", [pick]);
  expect(res).toEqual({ ok: true, linked: 1, failed: [], skipped: 0 });
  expect(revalidatePath).toHaveBeenCalledWith("/admin/agencies");
});

it("refuses an empty choice without calling Google", async () => {
  role("ADMIN");
  expect(await linkMatchingAccounts("a1", [])).toEqual({ ok: false, error: "Tick at least one account to link" });
  expect(apply).not.toHaveBeenCalled();
});

it("answers plainly when the run throws", async () => {
  role("ADMIN");
  propose.mockRejectedValue(new Error("secret detail"));
  expect(await findMatchingAccounts("a1")).toEqual({ ok: false, error: "Couldn't read the accounts. Try again." });
});
