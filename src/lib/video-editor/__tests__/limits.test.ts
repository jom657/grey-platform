jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    systemSettings: { upsert: jest.fn(), update: jest.fn() },
    videoRun: { count: jest.fn() },
  },
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/role-guards", () => ({ rejectIfClient: jest.fn() }));

import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { checkRunAllowed, phtDayStart } from "@/lib/video-editor/limits";
import { updateVideoEditorSettings } from "@/actions/video-editor-settings";

const db = prisma as unknown as { systemSettings: Record<string, jest.Mock>; videoRun: Record<string, jest.Mock> };
const settings = (enabled: boolean, cap: number) =>
  db.systemSettings.upsert.mockResolvedValue({ videoEditorEnabled: enabled, videoEditorDailyRunCap: cap });
beforeEach(() => jest.clearAllMocks());

describe("phtDayStart", () => {
  it("is the most recent midnight in the Philippines (UTC+8)", () => {
    expect(phtDayStart(new Date("2026-10-19T15:59:00Z")).toISOString()).toBe("2026-10-18T16:00:00.000Z");
    expect(phtDayStart(new Date("2026-10-19T16:00:00Z")).toISOString()).toBe("2026-10-19T16:00:00.000Z");
  });
});

describe("checkRunAllowed", () => {
  it("refuses while an admin has paused the editor", async () => {
    settings(false, 20);
    db.videoRun.count.mockResolvedValue(0);
    expect(await checkRunAllowed()).toMatchObject({ ok: false, reason: "Video editor is paused by an admin" });
  });

  it("refuses at the daily cap with the exact message", async () => {
    settings(true, 20);
    db.videoRun.count.mockResolvedValue(20);
    expect(await checkRunAllowed()).toEqual({
      ok: false,
      reason: "Daily limit reached (20/20), resets at midnight PHT",
      used: 20,
      cap: 20,
    });
  });

  it("allows below the cap and counts runs since PHT midnight", async () => {
    settings(true, 20);
    db.videoRun.count.mockResolvedValue(19);
    const now = new Date("2026-10-19T03:00:00Z");
    expect(await checkRunAllowed(now)).toEqual({ ok: true, used: 19, cap: 20 });
    expect(db.videoRun.count).toHaveBeenCalledWith({ where: { createdAt: { gte: new Date("2026-10-18T16:00:00Z") } } });
  });
});

describe("updateVideoEditorSettings", () => {
  it("is admin only", async () => {
    (rejectIfClient as jest.Mock).mockResolvedValue({ ok: true, role: "MANAGER", userId: "u" });
    expect(await updateVideoEditorSettings({ enabled: false })).toEqual({ ok: false, error: "Forbidden" });
    expect(db.systemSettings.upsert).not.toHaveBeenCalled();
  });

  it("no longer takes a results folder (it is fixed in code)", async () => {
    (rejectIfClient as jest.Mock).mockResolvedValue({ ok: true, role: "ADMIN", userId: "u" });
    await updateVideoEditorSettings({ enabled: true, driveFolder: "https://drive.google.com/drive/folders/x" } as never);
    expect(db.systemSettings.upsert.mock.calls[0][0].update).toEqual({ videoEditorEnabled: true });
  });

  it("rejects a cap outside 0-500", async () => {
    (rejectIfClient as jest.Mock).mockResolvedValue({ ok: true, role: "ADMIN", userId: "u" });
    expect(await updateVideoEditorSettings({ dailyRunCap: 501 })).toEqual({ ok: false, error: "The daily cap must be a whole number from 0 to 500" });
  });
});
