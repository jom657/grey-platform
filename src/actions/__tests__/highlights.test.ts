jest.mock("@/lib/project-analytics/access", () => ({ requireProjectAnalyticsAccess: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientReportBrief: { findUnique: jest.fn(), upsert: jest.fn() },
    monthlyHighlight: { findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
    industryUpdate: { findUnique: jest.fn(), upsert: jest.fn() },
    automation: { findUnique: jest.fn() },
    automationClient: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "m1" }) }));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => true }));
jest.mock("@/lib/magnet/queries", () => ({ getMagnetClient: jest.fn() }));
jest.mock("@/lib/highlights/draft", () => ({
  requestHighlightDraft: jest.fn(),
  expireStaleDrafts: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";
import { getMagnetClient } from "@/lib/magnet/queries";
import { requestHighlightDraft } from "@/lib/highlights/draft";
import {
  approveHighlights,
  draftHighlights,
  getHighlights,
  listHighlightReview,
  saveHighlightEdits,
  saveIndustryUpdate,
  saveReportBrief,
} from "@/actions/highlights";
import type { MonthFacts } from "@/lib/highlights/types";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const access = requireProjectAnalyticsAccess as jest.Mock;

const facts: MonthFacts = {
  month: "2026-09",
  businessName: "Acme",
  website: {
    organicSessions: { prior: 100, current: 138 },
    allSessions: { prior: 200, current: 210 },
    users: { prior: 150, current: 160 },
    newUsers: { prior: 120, current: 130 },
    returningUsers: { prior: 30, current: 30 },
    organicShare: 65.7,
  },
  search: null,
  keywords: null,
  gbp: null,
};
const row = (status: string, month = "2026-09") => ({
  id: `h-${month}`, magnetClientId: 7, month, status, facts,
  paragraphs: { website: "AI text 138.", search: null, keywords: null, gbp: null },
  edited: null, error: status === "FAILED" ? "boom" : null, teamNote: "internal", approvedAt: null,
});

const asClient = () => access.mockResolvedValue({ userId: "c1", role: "CLIENT", isClient: true, magnetClientId: 7, clientAccountId: null });
const asMember = () => access.mockResolvedValue({ userId: "m1", role: "MEMBER", isClient: false, magnetClientId: 7, clientAccountId: null });

beforeEach(() => {
  jest.clearAllMocks();
  (getMagnetClient as jest.Mock).mockResolvedValue({ id: 7, business_name: "Acme" });
  db.clientReportBrief.findUnique.mockResolvedValue({ goal: "Rank higher", strategy: "", roadblocks: null, notes: null });
  db.industryUpdate.findUnique.mockResolvedValue(null);
  db.monthlyHighlight.updateMany.mockResolvedValue({ count: 1 });
});

describe("getHighlights", () => {
  it("gives a client only approved months and no report for an unapproved one", async () => {
    asClient();
    db.monthlyHighlight.findMany.mockResolvedValue([row("APPROVED", "2026-08"), row("READY", "2026-09")]);
    db.monthlyHighlight.findUnique.mockResolvedValue(row("READY", "2026-09"));
    const v = await getHighlights("p1", "2026-09");
    if ("state" in v) throw new Error("unexpected");
    expect(v.months.map((m) => m.month)).toEqual(["2026-08"]);
    expect(v.report).toBeNull();
    expect(v.canEdit).toBe(false);
    expect(v.brief).toEqual({ goal: "Rank higher", strategy: null, roadblocks: null, notes: null });
  });

  it("never sends team-only fields to a client", async () => {
    asClient();
    db.monthlyHighlight.findMany.mockResolvedValue([row("APPROVED")]);
    db.monthlyHighlight.findUnique.mockResolvedValue(row("APPROVED"));
    const v = await getHighlights("p1", "2026-09");
    if ("state" in v) throw new Error("unexpected");
    expect(v.report).toMatchObject({ teamNote: null, error: null, aiParagraphs: null });
    expect(v.report!.lines.website[0]).toContain("138");
  });

  it("gives the team every finished month with its status", async () => {
    asMember();
    db.monthlyHighlight.findMany.mockResolvedValue([row("FAILED")]);
    db.monthlyHighlight.findUnique.mockResolvedValue(row("FAILED"));
    const v = await getHighlights("p1", "2026-09");
    if ("state" in v) throw new Error("unexpected");
    expect(v.months.length).toBe(12);
    expect(v.months.find((m) => m.month === "2026-09")?.status).toBe("FAILED");
    expect(v.report?.error).toBe("boom");
    expect(v.canEditNews).toBe(false);
  });
});

describe("Google news before drafting", () => {
  it("gives the team the month's news even when the month has no draft", async () => {
    asMember();
    db.monthlyHighlight.findMany.mockResolvedValue([]);
    db.monthlyHighlight.findUnique.mockResolvedValue(null);
    db.industryUpdate.findUnique.mockResolvedValue({ body: "Spam update" });
    const v = await getHighlights("p1", "2026-09");
    if ("state" in v) throw new Error("unexpected");
    expect(v.report).toBeNull();
    expect(v.news).toBe("Spam update");
  });

  it("never gives a client news outside an approved report", async () => {
    asClient();
    db.monthlyHighlight.findMany.mockResolvedValue([]);
    db.industryUpdate.findUnique.mockResolvedValue({ body: "Spam update" });
    const v = await getHighlights("p1", "2026-09");
    if ("state" in v) throw new Error("unexpected");
    expect(v.news).toBeNull();
  });
});

describe("team month list", () => {
  it("includes saved months older than the last 12", async () => {
    asMember();
    db.monthlyHighlight.findMany.mockResolvedValue([row("APPROVED", "2024-03")]);
    db.monthlyHighlight.findUnique.mockResolvedValue(null);
    const v = await getHighlights("p1");
    if ("state" in v) throw new Error("unexpected");
    expect(v.months.length).toBe(13);
    expect(v.months.at(-1)).toMatchObject({ month: "2024-03", status: "APPROVED" });
  });
});

describe("writes", () => {
  it("are refused for clients", async () => {
    asClient();
    const no = { ok: false, error: "Not allowed" };
    expect(await saveReportBrief("p1", { goal: "x", strategy: null, roadblocks: null, notes: null })).toEqual(no);
    expect(await draftHighlights("p1", "2026-09")).toEqual(no);
    expect(await approveHighlights("p1", "2026-09")).toEqual(no);
    expect(requestHighlightDraft).not.toHaveBeenCalled();
  });

  it("only lets admins and managers edit Google news", async () => {
    asMember();
    expect(await saveIndustryUpdate("p1", "2026-09", "Spam update")).toEqual({ ok: false, error: "Not allowed" });
    expect(db.industryUpdate.upsert).not.toHaveBeenCalled();
  });

  it("approves only a READY month", async () => {
    asMember();
    db.monthlyHighlight.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await approveHighlights("p1", "2026-09")).toEqual({ ok: false, error: "Only a draft that's ready can be approved" });
    expect(db.monthlyHighlight.updateMany.mock.calls[0][0].where).toMatchObject({ status: "READY" });
  });

  it("lets the team write a failed month by hand, which makes it ready", async () => {
    asMember();
    db.monthlyHighlight.findUnique.mockResolvedValue(row("FAILED"));
    const r = await saveHighlightEdits("p1", "2026-09", { website: "Organic visits grew 38% to 138.", search: null, keywords: null, gbp: null });
    expect(r).toEqual({ ok: true });
    const arg = db.monthlyHighlight.updateMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ status: { in: ["READY", "FAILED"] } });
    expect(arg.data).toMatchObject({ status: "READY", error: null });
  });

  it("refuses edits with a number that isn't in the month's facts", async () => {
    asMember();
    db.monthlyHighlight.findUnique.mockResolvedValue(row("READY"));
    const r = await saveHighlightEdits("p1", "2026-09", { website: "Visits grew 40%.", search: null, keywords: null, gbp: null });
    expect(r.ok).toBe(false);
    expect(db.monthlyHighlight.updateMany).not.toHaveBeenCalled();
  });
});

describe("listHighlightReview", () => {
  it("lists every enrolled client with its status for the month, newest finished month by default", async () => {
    db.automation.findUnique.mockResolvedValue({ id: "a1" });
    db.automationClient.findMany.mockResolvedValue([
      { clientAccount: { id: "c1", businessName: "Acme", magnetClientId: 7, project: { id: "p1" } } },
      { clientAccount: { id: "c2", businessName: "Beta", magnetClientId: 8, project: null } },
    ]);
    db.monthlyHighlight.findMany.mockResolvedValue([
      { magnetClientId: 7, status: "READY", error: null, draftedAt: new Date("2026-10-04T18:05:00Z"), approvedAt: null },
    ]);
    const r = await listHighlightReview("2026-09");
    expect(r.month).toBe("2026-09");
    expect(r.rows).toEqual([
      expect.objectContaining({ businessName: "Acme", status: "READY", projectId: "p1" }),
      expect.objectContaining({ businessName: "Beta", status: "NONE", projectId: null }),
    ]);
    expect(r.counts).toEqual({ NONE: 1, DRAFTING: 0, READY: 1, FAILED: 0, APPROVED: 0 });
  });
});
