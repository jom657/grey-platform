// The portal save action: the agency always comes from agencyAuth(), never
// from the request; input is size-checked.
const agencyAuth = jest.fn();
// requirePortalWrite() reads portalAuth(); a real agency user is viewer: "agency", canWrite: true.
jest.mock("@/lib/auth", () => ({
  portalAuth: async () => {
    const me = await agencyAuth();
    return me ? { ...me, viewer: "agency", canWrite: true } : null;
  },
}));
const savePortalOnboarding = jest.fn();
class PortalNotFoundError extends Error {}
jest.mock("@/lib/portal/onboarding", () => ({ savePortalOnboarding, PortalNotFoundError }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/onboarding/forms", () => ({ FormWriteError: class FormWriteError extends Error {} }));

import { savePortalOnboardingAnswers } from "../portal";

beforeEach(() => jest.clearAllMocks());

it("refuses without an agency session", async () => {
  agencyAuth.mockResolvedValue(null);
  await expect(savePortalOnboardingAnswers("c1", { name: "x" })).resolves.toEqual({ ok: false, error: expect.any(String) });
  expect(savePortalOnboarding).not.toHaveBeenCalled();
});

it("uses the session's agency, never one in the input", async () => {
  agencyAuth.mockResolvedValue({ userId: "u1", agencyId: "B", agencyRole: "STAFF" });
  savePortalOnboarding.mockResolvedValue({ completion: { completedSections: 1, totalSections: 2, pct: 50 } });
  const r = await savePortalOnboardingAnswers("c1", { name: "x", agencyId: "A" } as never);
  expect(savePortalOnboarding).toHaveBeenCalledWith("B", "c1", { name: "x", agencyId: "A" });
  expect(r).toEqual({ ok: true, completion: { completedSections: 1, totalSections: 2, pct: 50 } });
});

it("rejects oversized input", async () => {
  agencyAuth.mockResolvedValue({ userId: "u1", agencyId: "B", agencyRole: "OWNER" });
  const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, "v"]));
  await expect(savePortalOnboardingAnswers("c1", many)).resolves.toMatchObject({ ok: false });
  await expect(savePortalOnboardingAnswers("c1", { big: "x".repeat(25_000) })).resolves.toMatchObject({ ok: false });
  expect(savePortalOnboarding).not.toHaveBeenCalled();
});

it("answers 'not found' for another agency's client", async () => {
  agencyAuth.mockResolvedValue({ userId: "u1", agencyId: "B", agencyRole: "OWNER" });
  savePortalOnboarding.mockRejectedValue(new PortalNotFoundError("nope"));
  await expect(savePortalOnboardingAnswers("clientOfA", { name: "x" })).resolves.toEqual({ ok: false, error: "Client not found" });
});
