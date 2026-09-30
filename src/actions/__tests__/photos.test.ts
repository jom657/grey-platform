jest.mock("@/lib/agents/auth", () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    photoCandidate: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn(), delete: jest.fn(), findMany: jest.fn() },
    automation: { findUnique: jest.fn() },
    automationClient: { upsert: jest.fn(), findUnique: jest.fn() },
    photoAutomationConfig: { update: jest.fn() },
    skillRun: { findFirst: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/photos/publish", () => ({
  publishPhotoCandidate: jest.fn().mockResolvedValue({ ok: true, status: "PUBLISHED" }),
}));
jest.mock("@/lib/photos/config", () => ({
  ...jest.requireActual("@/lib/photos/config"),
  getOrCreatePhotoConfig: jest.fn().mockResolvedValue({ id: "cfg", autoPublish: true }),
  geocodeCity: jest.fn(),
}));
jest.mock("@/lib/photos/context", () => ({ resolvePhotosFolder: jest.fn() }));
jest.mock("@/lib/wordpress/client", () => ({ wpTestConnection: jest.fn() }));

import prisma from "@/lib/prisma";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import {
  approvePhotos,
  rejectPhoto,
  restorePhoto,
  updatePhoto,
  setPhotoEnrollment,
  getPhotoPanelState,
  updatePhotoSettings,
} from "@/actions/photos";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
beforeEach(() => jest.clearAllMocks());

it("approves each id through the publisher with the approver", async () => {
  const res = await approvePhotos(["a", "b"]);
  expect(res).toEqual({ ok: true, results: [{ id: "a", status: "PUBLISHED" }, { id: "b", status: "PUBLISHED" }] });
  expect(publishPhotoCandidate).toHaveBeenCalledWith("a", { userId: "u1" });
});

it("rejects only pending photos", async () => {
  db.photoCandidate.updateMany.mockResolvedValue({ count: 0 });
  expect(await rejectPhoto("a")).toEqual({ ok: false, error: "Photo is not awaiting approval" });
  expect(db.photoCandidate.updateMany).toHaveBeenCalledWith({
    where: { id: "a", status: "PENDING_APPROVAL" },
    data: { status: "REJECTED_TEAM", decidedByUserId: "u1" },
  });
});

it("restores a rejected photo by deleting its row", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ id: "a", status: "REJECTED_AI" });
  expect(await restorePhoto("a")).toEqual({ ok: true });
  expect(db.photoCandidate.delete).toHaveBeenCalledWith({ where: { id: "a" } });
});

it("merges usage flags and strips dashes from edited copy", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ id: "a", usage: { lsa: true } });
  await updatePhoto("a", { caption: "Nice — door", usage: { social: true } });
  expect(db.photoCandidate.update).toHaveBeenCalledWith({
    where: { id: "a" },
    data: { caption: "Nice, door", usage: { lsa: true, social: true } },
  });
});

it("enrolls through the photo automation's AutomationClient row", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1" });
  expect(await setPhotoEnrollment("cla", true)).toEqual({ ok: true });
  expect(db.automationClient.upsert).toHaveBeenCalledWith({
    where: { automationId_clientAccountId: { automationId: "auto1", clientAccountId: "cla" } },
    create: { automationId: "auto1", clientAccountId: "cla", enabled: true },
    update: { enabled: true },
  });
});

it("reports a missing automation instead of throwing", async () => {
  db.automation.findUnique.mockResolvedValue(null);
  expect(await setPhotoEnrollment("cla", true)).toEqual({
    ok: false,
    error: "Photo Optimization automation isn't set up yet",
  });
});

it("builds the panel state with the last run headline", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1", enabled: true, nextRunAt: new Date("2026-10-01") });
  db.automationClient.findUnique.mockResolvedValue({ enabled: true });
  db.skillRun.findFirst.mockResolvedValue({
    queuedAt: new Date("2026-09-01"),
    status: "COMPLETED",
    output: { result: "OK — 5 picked (awaiting approval) · 3 rejected · 1 held\nIDENTIFYING: 3" },
    error: null,
  });
  const s = await getPhotoPanelState("cla");
  expect(s.enrolled).toBe(true);
  expect(s.autoPublish).toBe(true);
  expect(s.lastRun).toEqual({
    at: new Date("2026-09-01"),
    ok: true,
    headline: "OK — 5 picked (awaiting approval) · 3 rejected · 1 held",
  });
});

it("uses the error as the headline for a failed run", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1", enabled: true, nextRunAt: null });
  db.automationClient.findUnique.mockResolvedValue(null);
  db.skillRun.findFirst.mockResolvedValue({ queuedAt: new Date("2026-09-01"), status: "FAILED", output: null, error: "timed out" });
  expect((await getPhotoPanelState("cla")).lastRun).toEqual({ at: new Date("2026-09-01"), ok: false, headline: "timed out" });
});

it("surfaces config validation errors", async () => {
  expect(await updatePhotoSettings("cla", { maxPerRun: 50 })).toEqual({
    ok: false,
    error: "Max photos per run must be between 1 and 10",
  });
});
