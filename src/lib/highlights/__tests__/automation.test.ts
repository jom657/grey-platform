jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  clientHasFeature: async () => true,
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    automationClient: { findMany: jest.fn() },
    automation: { update: jest.fn() },
    monthlyHighlight: { findUnique: jest.fn() },
    skillRun: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => true }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("../draft", () => ({
  requestHighlightDraft: jest.fn(),
  runHighlightDraft: jest.fn(),
  expireStaleDrafts: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { magnetQuery } from "@/lib/magnet/db";
import { notifyDiscord } from "@/lib/notifications/discord";
import { expireStaleDrafts, requestHighlightDraft, runHighlightDraft } from "../draft";
import { runHighlightsFanout, runHighlightsForClient } from "../automation";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const base = { automationId: "a1", skillId: "s1", skillName: "monthly_highlights", month: "2026-09" };

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", status: "ACTIVE", magnetClientId: 7 });
  db.skillRun.create.mockResolvedValue({ id: "run1" });
  db.skillRun.update.mockResolvedValue({});
  (requestHighlightDraft as jest.Mock).mockResolvedValue({ id: "h1", started: true });
});

describe("runHighlightsForClient", () => {
  it("refuses a client that isn't linked to analytics", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", status: "ACTIVE", magnetClientId: null });
    const r = await runHighlightsForClient({ ...base, clientAccountId: "c1" });
    expect(r).toMatchObject({ ok: false, status: "failed" });
    expect(r.summary).toMatch(/not linked to analytics/);
    expect(db.skillRun.create).not.toHaveBeenCalled();
  });

  it("skips a month that is already ready, approved or drafting, and logs it", async () => {
    db.monthlyHighlight.findUnique.mockResolvedValueOnce({ status: "READY" });
    const r = await runHighlightsForClient({ ...base, clientAccountId: "c1" });
    expect(r).toMatchObject({ ok: true, status: "skipped" });
    expect(requestHighlightDraft).not.toHaveBeenCalled();
    expect(db.skillRun.update.mock.calls.at(-1)![0].data).toMatchObject({
      status: "COMPLETED",
      output: { result: "Skipped: September 2026 is already ready to review." },
    });
  });

  it("drafts, waits for the run and records it as ready to review", async () => {
    db.monthlyHighlight.findUnique
      .mockResolvedValueOnce(null) // before: not drafted
      .mockResolvedValueOnce({ status: "READY", error: null }); // after the run
    const r = await runHighlightsForClient({ ...base, clientAccountId: "c1" });
    expect(requestHighlightDraft).toHaveBeenCalledWith(7, "2026-09", { inline: true });
    expect(runHighlightDraft).toHaveBeenCalledWith("h1");
    expect(r).toMatchObject({ ok: true, status: "drafted" });
    expect(db.skillRun.create.mock.calls[0][0].data).toMatchObject({
      automationId: "a1", skillId: "s1", clientAccountId: "c1", status: "RUNNING",
    });
    expect(db.skillRun.update.mock.calls.at(-1)![0].data).toMatchObject({
      status: "COMPLETED",
      output: { result: "September 2026 drafted, ready to review." },
    });
  });

  it("records a draft that ended FAILED as a failed run", async () => {
    db.monthlyHighlight.findUnique
      .mockResolvedValueOnce({ status: "FAILED" })
      .mockResolvedValueOnce({ status: "FAILED", error: "Couldn't draft yet, try again." });
    const r = await runHighlightsForClient({ ...base, clientAccountId: "c1" });
    expect(r).toMatchObject({ ok: false, status: "failed" });
    expect(db.skillRun.update.mock.calls.at(-1)![0].data).toMatchObject({
      status: "FAILED",
      error: "Couldn't draft yet, try again.",
    });
  });
});

describe("runHighlightsFanout", () => {
  it("expires stuck drafts, runs enrolled linked clients one at a time and posts one digest", async () => {
    db.automationClient.findMany.mockResolvedValue([
      { clientAccount: { id: "c1", businessName: "Acme", magnetClientId: 7 } },
      { clientAccount: { id: "c2", businessName: "Beta", magnetClientId: 8 } },
      { clientAccount: { id: "c3", businessName: "Gone", magnetClientId: 9 } },
    ]);
    (magnetQuery as jest.Mock).mockResolvedValue([{ id: 7 }, { id: 8 }]); // 9 is inactive in magnet
    db.clientAccount.findUnique
      .mockResolvedValueOnce({ businessName: "Acme", status: "ACTIVE", magnetClientId: 7 })
      .mockResolvedValueOnce({ businessName: "Beta", status: "ACTIVE", magnetClientId: 8 });
    db.monthlyHighlight.findUnique
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ status: "READY" }) // Acme drafted
      .mockResolvedValueOnce({ status: "APPROVED" }); // Beta skipped

    const r = await runHighlightsFanout(
      { id: "a1", skillId: "s1", skill: { name: "monthly_highlights" }, name: "Monthly highlights", digestChannel: "monthly-highlights" },
      new Date("2026-10-04T18:00:00Z")
    );

    expect(expireStaleDrafts).toHaveBeenCalled();
    expect(r).toEqual({ ran: 1, failed: 0 });
    const msg = (notifyDiscord as jest.Mock).mock.calls[0][1].content as string;
    expect(msg).toContain("September 2026");
    expect(msg).toContain("1 drafted");
    expect(msg).toContain("1 skipped");
    expect(db.automation.update.mock.calls.at(-1)![0].data).toMatchObject({ lastRunOk: true });
  });
});
