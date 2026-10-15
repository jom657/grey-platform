jest.mock("@/lib/agents/auth", () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    photoCandidate: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn(), delete: jest.fn(), findMany: jest.fn(), groupBy: jest.fn() },
    automation: { findUnique: jest.fn() },
    automationClient: { upsert: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    photoAutomationConfig: { update: jest.fn() },
    skillRun: { findFirst: jest.fn(), findMany: jest.fn() },
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn() },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: jest.fn(() => true), magnetQuery: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn(() => true) }));
jest.mock("@/lib/gbp/linkage", () => ({ resolveGbpLinkage: jest.fn(), getClientGbpLocationNames: jest.fn() }));
jest.mock("@/lib/automations/run-client", () => ({
  checkClientRunnable: jest.fn().mockResolvedValue({ ok: true, businessName: "A" }),
  runAutomationForClient: jest.fn(),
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
  listPhotoClients,
  startPhotoRun,
} from "@/actions/photos";
import { isMagnetConfigured, magnetQuery } from "@/lib/magnet/db";
import { resolveGbpLinkage } from "@/lib/gbp/linkage";
import { checkClientRunnable, runAutomationForClient } from "@/lib/automations/run-client";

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
    running: false,
    at: new Date("2026-09-01"),
    ok: true,
    headline: "OK — 5 picked (awaiting approval) · 3 rejected · 1 held",
  });
});

it("uses the error as the headline for a failed run", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1", enabled: true, nextRunAt: null });
  db.automationClient.findUnique.mockResolvedValue(null);
  db.skillRun.findFirst.mockResolvedValue({ queuedAt: new Date("2026-09-01"), status: "FAILED", output: null, error: "timed out" });
  expect((await getPhotoPanelState("cla")).lastRun).toEqual({ at: new Date("2026-09-01"), ok: false, running: false, headline: "timed out" });
});

it("surfaces config validation errors", async () => {
  expect(await updatePhotoSettings("cla", { maxPerRun: 50 })).toEqual({
    ok: false,
    error: "Max photos per run must be between 1 and 10",
  });
});

const client = (id: string, magnetClientId: number | null, extra: Record<string, unknown> = {}) => ({
  id,
  businessName: id.toUpperCase(),
  magnetClientId,
  aiContext: "ctx",
  services: "Roofing",
  serviceArea: null,
  address: null,
  clientDrive: null,
  project: { googleDriveFolderId: "root" },
  photoAutomationConfig: {
    geoPoints: [{ city: "Plano", state: "TX", lat: 1, lng: 2 }],
    photosFolderId: null,
    wpSiteUrl: null,
    wpUsername: null,
    wpAppPasswordEnc: null,
  },
  ...extra,
});

describe("listPhotoClients", () => {
  beforeEach(() => {
    db.automation.findUnique.mockResolvedValue({ id: "auto1" });
    db.clientAccount.findMany.mockResolvedValue([
      client("a", 1),
      client("b", 2),
      client("c", 3),
      client("d", null), // no magnet link
      client("e", 5), // cancelled in magnet, but enrolled with pending photos
    ]);
    (magnetQuery as jest.Mock).mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    db.automationClient.findMany.mockResolvedValue([
      { clientAccountId: "b", enabled: true },
      { clientAccountId: "e", enabled: true },
    ]);
    db.photoCandidate.groupBy.mockResolvedValue([
      { clientAccountId: "c", status: "PENDING_APPROVAL", _count: { _all: 2 } },
      { clientAccountId: "e", status: "PENDING_APPROVAL", _count: { _all: 4 } },
    ]);
    db.skillRun.findMany.mockResolvedValue([
      { clientAccountId: "a", queuedAt: new Date("2026-10-01"), status: "COMPLETED", output: { result: "Picked 3\nmore" }, error: null },
    ]);
    (resolveGbpLinkage as jest.Mock).mockResolvedValue({ locationsByClient: new Map([["a", ["loc/1"]]]) });
  });

  it("shows only magnet-active clients, even if others are enrolled or have photos", async () => {
    const res = await listPhotoClients();
    expect(res.automationId).toBe("auto1");
    expect(res.rows.map((r) => r.id)).toEqual(["a", "b", "c"]); // d: no magnet link; e: cancelled
  });

  it("falls back to hub-active clients when magnet isn't configured", async () => {
    (isMagnetConfigured as jest.Mock).mockReturnValueOnce(false);
    const res = await listPhotoClients();
    expect(res.rows.map((r) => r.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("fills enrollment, pending count, last run and the GBP item", async () => {
    const { rows } = await listPhotoClients();
    const [a, b, c] = rows;
    expect(a.lastRun).toEqual({ at: new Date("2026-10-01"), ok: true, running: false, headline: "Picked 3" });
    expect(a.checklist.items.find((i) => i.key === "gbp")?.state).toBe("ok");
    expect(b.enrolled).toBe(true);
    expect(b.checklist.items.find((i) => i.key === "gbp")?.state).toBe("missing");
    expect(c.pending).toBe(2);
  });

  it("works before the automation is seeded", async () => {
    db.automation.findUnique.mockResolvedValue(null);
    const res = await listPhotoClients();
    expect(res.automationId).toBeNull();
    expect(res.rows.every((r) => !r.enrolled && r.lastRun === null)).toBe(true);
  });
});

it("treats a completed but BLOCKED run as not ok", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1", enabled: true, nextRunAt: null });
  db.automationClient.findUnique.mockResolvedValue(null);
  db.skillRun.findFirst.mockResolvedValue({
    queuedAt: new Date("2026-09-01"),
    status: "COMPLETED",
    output: { result: "BLOCKED — No GBP location linked" },
    error: null,
  });
  expect((await getPhotoPanelState("cla")).lastRun).toMatchObject({ ok: false, running: false });
});

describe("startPhotoRun", () => {
  beforeEach(() => {
    db.automation.findUnique.mockResolvedValue({ id: "auto1" });
    db.skillRun.findFirst.mockResolvedValue(null);
  });

  it("starts the run in the background and returns at once", async () => {
    let finish!: (v: unknown) => void;
    (runAutomationForClient as jest.Mock).mockReturnValue(new Promise((r) => (finish = r)));
    const res = await startPhotoRun("a");
    expect(res.ok).toBe(true);
    expect(runAutomationForClient).toHaveBeenCalledWith("auto1", "a");
    finish({ ok: true, message: "done" }); // still pending when we returned
  });

  it("refuses a second run while one is in progress", async () => {
    db.skillRun.findFirst.mockResolvedValue({ id: "run1" });
    const res = await startPhotoRun("a");
    expect(res).toEqual({ ok: false, message: "A run is already in progress for this client." });
    expect(runAutomationForClient).not.toHaveBeenCalled();
  });

  it("refuses clients that can't run, without starting anything", async () => {
    (checkClientRunnable as jest.Mock).mockResolvedValueOnce({ ok: false, message: "This client has no AI Context to run against." });
    expect((await startPhotoRun("a")).message).toMatch(/AI Context/);
    expect(runAutomationForClient).not.toHaveBeenCalled();
  });

  it("refuses when the automation isn't seeded", async () => {
    db.automation.findUnique.mockResolvedValue(null);
    expect((await startPhotoRun("a")).ok).toBe(false);
  });

  it("logs instead of crashing when the background run fails", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    (runAutomationForClient as jest.Mock).mockRejectedValue(new Error("sidecar down"));
    await startPhotoRun("a");
    await new Promise((r) => setImmediate(r));
    expect(spy).toHaveBeenCalledWith("[photos] background run failed", "a", expect.any(Error));
    spy.mockRestore();
  });
});
