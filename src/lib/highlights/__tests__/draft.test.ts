const db = {
  monthlyHighlight: {
    findUnique: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
  clientReportBrief: { findUnique: jest.fn() },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: db }));
jest.mock("@prisma/client", () => ({ Prisma: { DbNull: "DbNull" } }));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/magnet/queries", () => ({ getMagnetClient: jest.fn() }));
jest.mock("../facts", () => ({ buildMonthFacts: jest.fn() }));

import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { getMagnetClient } from "@/lib/magnet/queries";
import { buildMonthFacts } from "../facts";
import { expireStaleDrafts, requestHighlightDraft, runHighlightDraft } from "../draft";
import type { MonthFacts } from "../types";

const sidecar = runSidecarPrompt as jest.Mock;
const CLAIM = new Date("2026-10-31T12:00:00Z");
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
const good = JSON.stringify({ website: "Organic visits grew 38% to 138.", search: null, keywords: null, gbp: null });
const bad = JSON.stringify({ website: "Organic visits grew 40%.", search: null, keywords: null, gbp: null });

beforeEach(() => {
  jest.clearAllMocks();
  (getMagnetClient as jest.Mock).mockResolvedValue({ id: 7, business_name: "Acme" });
  (buildMonthFacts as jest.Mock).mockResolvedValue(facts);
  db.clientReportBrief.findUnique.mockResolvedValue(null);
  db.monthlyHighlight.findUnique.mockResolvedValue({
    id: "h1", status: "DRAFTING", teamNote: null, magnetClientId: 7, month: "2026-09", draftedAt: CLAIM,
  });
  db.monthlyHighlight.updateMany.mockResolvedValue({ count: 1 });
});

describe("requestHighlightDraft", () => {
  it("doesn't start a second run while one is drafting", async () => {
    db.monthlyHighlight.findUnique.mockResolvedValueOnce({ id: "h1", status: "DRAFTING", updatedAt: new Date() });
    db.monthlyHighlight.updateMany.mockResolvedValueOnce({ count: 0 });
    const r = await requestHighlightDraft(7, "2026-09", { inline: true });
    expect(r).toEqual({ id: "h1", started: false });
    expect(sidecar).not.toHaveBeenCalled();
  });

  it("refuses an approved month", async () => {
    db.monthlyHighlight.findUnique.mockResolvedValueOnce({ id: "h1", status: "APPROVED", updatedAt: new Date() });
    await expect(requestHighlightDraft(7, "2026-09", {})).rejects.toThrow(/Unapprove/);
  });

  it("creates a new row for a first draft", async () => {
    db.monthlyHighlight.findUnique.mockResolvedValueOnce(null);
    db.monthlyHighlight.create.mockResolvedValueOnce({ id: "new" });
    const r = await requestHighlightDraft(7, "2026-09", { note: "mention the new page", inline: true });
    expect(r).toEqual({ id: "new", started: true });
    expect(db.monthlyHighlight.create.mock.calls[0][0].data).toMatchObject({
      magnetClientId: 7, month: "2026-09", status: "DRAFTING", teamNote: "mention the new page",
    });
  });
});

describe("runHighlightDraft", () => {
  it("retries once with the errors, then stores a READY draft", async () => {
    sidecar.mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
    await runHighlightDraft("h1");
    expect(sidecar).toHaveBeenCalledTimes(2);
    expect(sidecar.mock.calls[1][0].prompt).toContain("40");
    const last = db.monthlyHighlight.updateMany.mock.calls.at(-1)![0];
    expect(last.where).toEqual({ id: "h1", status: "DRAFTING", draftedAt: CLAIM });
    expect(last.data.status).toBe("READY");
    expect(last.data.paragraphs.website).toBe("Organic visits grew 38% to 138.");
  });

  it("marks the row FAILED after two bad answers", async () => {
    sidecar.mockResolvedValue(bad);
    await runHighlightDraft("h1");
    const last = db.monthlyHighlight.updateMany.mock.calls.at(-1)![0];
    expect(last.data.status).toBe("FAILED");
    expect(last.data.error).toMatch(/Couldn't draft yet/);
  });

  it("fails without calling the agent when the month has no data", async () => {
    (buildMonthFacts as jest.Mock).mockResolvedValueOnce({ ...facts, website: null });
    await runHighlightDraft("h1");
    expect(sidecar).not.toHaveBeenCalled();
    expect(db.monthlyHighlight.updateMany.mock.calls.at(-1)![0].data.error).toMatch(/No data/);
  });
});

describe("runHighlightDraft after a newer claim", () => {
  it("only writes to the claim it started from", async () => {
    sidecar.mockResolvedValueOnce(good);
    await runHighlightDraft("h1");
    const last = db.monthlyHighlight.updateMany.mock.calls.at(-1)![0];
    expect(last.where).toEqual({ id: "h1", status: "DRAFTING", draftedAt: CLAIM });
  });

  it("stops before a second attempt when the row was claimed again", async () => {
    sidecar.mockResolvedValueOnce(bad);
    db.monthlyHighlight.findUnique
      .mockResolvedValueOnce({ id: "h1", status: "DRAFTING", teamNote: null, magnetClientId: 7, month: "2026-09", draftedAt: CLAIM })
      .mockResolvedValueOnce({ status: "DRAFTING", draftedAt: new Date("2026-10-31T12:11:00Z") });
    await runHighlightDraft("h1");
    expect(sidecar).toHaveBeenCalledTimes(1);
    expect(db.monthlyHighlight.updateMany).not.toHaveBeenCalled();
  });

  it("keeps the facts on a failed draft so the team can write it by hand", async () => {
    sidecar.mockResolvedValue(bad);
    await runHighlightDraft("h1");
    const last = db.monthlyHighlight.updateMany.mock.calls.at(-1)![0];
    expect(last.data.status).toBe("FAILED");
    expect(last.data.facts).toEqual(facts);
  });

  it("claims with a fresh draftedAt token", async () => {
    db.monthlyHighlight.findUnique.mockResolvedValueOnce({ id: "h1", status: "FAILED", updatedAt: new Date() });
    await requestHighlightDraft(7, "2026-09", { inline: true });
    expect(db.monthlyHighlight.updateMany.mock.calls[0][0].data.draftedAt).toBeInstanceOf(Date);
  });
});

describe("expireStaleDrafts", () => {
  it("fails drafts stuck for more than 10 minutes", async () => {
    db.monthlyHighlight.updateMany.mockResolvedValueOnce({ count: 1 });
    const now = new Date("2026-10-31T12:00:00Z");
    expect(await expireStaleDrafts(now)).toBe(1);
    const arg = db.monthlyHighlight.updateMany.mock.calls[0][0];
    expect(arg.where.status).toBe("DRAFTING");
    expect(arg.where.updatedAt.lt).toEqual(new Date("2026-10-31T11:50:00Z"));
    expect(arg.data).toMatchObject({ status: "FAILED" });
  });
});
