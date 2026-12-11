/**
 * @jest-environment node
 */
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));
jest.mock("@/lib/platform-health/onboarding", () => ({ onboardingMatrix: jest.fn() }));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { onboardingMatrix } from "@/lib/platform-health/onboarding";
import { loadSetupDetails } from "../health-setup";

const findUser = (prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique;
const matrix = onboardingMatrix as jest.Mock;
const role = (r: string | null) => {
  (auth as jest.Mock).mockResolvedValue(r ? { user: { id: "u1" } } : null);
  findUser.mockResolvedValue(r ? { role: r } : null);
};
const cells = { GOOGLE_GBP: "MISSING", GOOGLE_GSC: "MISSING", GOOGLE_GA: "MISSING", WEBSITE: "MISSING", DRIVE: "MISSING", GOOGLE_ADS: "MISSING", LSA: "NOT_APPLICABLE" };

beforeEach(() => {
  jest.clearAllMocks();
  matrix.mockImplementation(async ({ agencyIds }: { agencyIds: string[] }) =>
    agencyIds.map((agencyId) => ({
      agencyId,
      agencyName: agencyId,
      clients: Array.from({ length: 12 }, (_, i) => ({ id: `${agencyId}-${i}`, name: `C${i}`, cells, complete: false })),
    })),
  );
});

it.each([null, "CLIENT", "AGENCY"])("refuses %s and reads nothing", async (r) => {
  role(r);
  expect(await loadSetupDetails(["A"])).toMatchObject({ ok: false });
  expect(matrix).not.toHaveBeenCalled();
});

it.each(["ADMIN", "MANAGER", "MEMBER"])("lets %s read, capped at 10 clients per agency", async (r) => {
  role(r);
  const res = await loadSetupDetails(["A"]);
  expect(res.ok).toBe(true);
  if (res.ok) {
    expect(res.details[0].clients).toHaveLength(10);
    expect(res.details[0].more).toBe(2);
  }
});

it("Expand all reads every agency in one matrix call", async () => {
  role("MEMBER");
  const res = await loadSetupDetails(["A", "B", "A"]);
  expect(matrix).toHaveBeenCalledTimes(1);
  expect(matrix).toHaveBeenCalledWith({ agencyId: null, agencyIds: ["A", "B"] });
  expect(res.ok && res.details.map((d) => d.agencyId)).toEqual(["A", "B"]);
});

it("rejects bad input", async () => {
  role("ADMIN");
  expect(await loadSetupDetails([""])).toMatchObject({ ok: false });
  expect(await loadSetupDetails("A" as unknown as string[])).toMatchObject({ ok: false });
  expect(await loadSetupDetails([])).toEqual({ ok: true, details: [] });
  expect(matrix).not.toHaveBeenCalled();
});
