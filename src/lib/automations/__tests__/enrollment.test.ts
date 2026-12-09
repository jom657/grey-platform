const clientHasFeature = jest.fn();
jest.mock("@/lib/agencies/features", () => ({ clientHasFeature: (...a: unknown[]) => clientHasFeature(...a) }));
const findAutomation = jest.fn();
const upsert = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { automation: { findUnique: (...a: unknown[]) => findAutomation(...a) }, automationClient: { upsert: (...a: unknown[]) => upsert(...a) } },
}));

import { setEnrollment } from "@/lib/automations/enrollment";

beforeEach(() => {
  jest.clearAllMocks();
  findAutomation.mockResolvedValue({ id: "a1", key: "blog-social" });
  clientHasFeature.mockResolvedValue(true);
});

it("setEnrollment upserts the join row by automation key", async () => {
  expect(await setEnrollment("blog-social", "c1", true)).toEqual({ ok: true });
  expect(findAutomation).toHaveBeenCalledWith({ where: { key: "blog-social" }, select: { id: true } });
  expect(upsert).toHaveBeenCalledWith({
    where: { automationId_clientAccountId: { automationId: "a1", clientAccountId: "c1" } },
    create: { automationId: "a1", clientAccountId: "c1", enabled: true },
    update: { enabled: true },
  });
});

it("setEnrollment refuses enabling when the automation feature is off", async () => {
  clientHasFeature.mockResolvedValue(false);
  const r = await setEnrollment("blog-social", "c1", true);
  expect(r.ok).toBe(false);
  expect(clientHasFeature).toHaveBeenCalledWith("c1", "automation:blog-social");
  expect(upsert).not.toHaveBeenCalled();
});

it("setEnrollment can still switch a client off when the feature is off, and refuses an unknown automation", async () => {
  clientHasFeature.mockResolvedValue(false);
  expect(await setEnrollment("blog-social", "c1", false)).toEqual({ ok: true });
  expect(upsert).toHaveBeenCalled();
  findAutomation.mockResolvedValue(null);
  expect(await setEnrollment("nope", "c1", true)).toEqual({ ok: false, error: "Not found" });
});
