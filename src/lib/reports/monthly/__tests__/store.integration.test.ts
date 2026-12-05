// Monthly report store against a real platform_* database with the canary agencies.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type { ReportContentV1 } from "../content";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

const content: ReportContentV1 = {
  v: 1,
  headline: [{ key: "calls", label: "Calls", value: 3, prev: 1, shown: true }],
  verdict: "ok",
  summary: "",
  improved: [],
  work: [],
  comingUp: "",
  note: "",
  goals: null,
};

run("monthly report store against canary data", () => {
  jest.setTimeout(30000);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, s: typeof import("../store");
  let A: string, B: string, aClient: string;
  const period = { start: "2026-11-01", end: "2026-11-30" };

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    s = await import("../store");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    aClient = (await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: A }, select: { id: true } })).id;
    await prisma.clientMonthlyReport.deleteMany({ where: { clientAccountId: aClient } });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.clientMonthlyReport.deleteMany({ where: { clientAccountId: aClient } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.clientMonthlyReport.deleteMany({ where: { clientAccountId: aClient } });
  });

  const draft = (month = "2026-11") => s.createDraft(A, aClient, month, period, content, { aiDraftedAt: null, aiError: null, userId: null });

  it("agency B cannot read or publish agency A's report", async () => {
    const r = await draft();
    expect(await s.getMonthlyReport(B, aClient, "2026-11")).toBeNull();
    expect(await s.listMonthlyReports(B, aClient, ["2026-11"])).toEqual([]);
    await expect(s.publish(B, r.id, null)).rejects.toThrow("Forbidden");
    await expect(s.saveDraftContent(B, r.id, content, null, r.updatedAt)).rejects.toThrow("Forbidden");
    await expect(s.unpublish(B, r.id)).rejects.toThrow("Forbidden");
    await expect(s.markSent(B, r.id, ["a@x.test"])).rejects.toThrow("Forbidden");
    await expect(s.createDraft(B, aClient, "2026-10", period, content, { aiDraftedAt: null, aiError: null, userId: null })).rejects.toThrow("Forbidden");
    expect((await s.getMonthlyReport(A, aClient, "2026-11"))?.status).toBe("DRAFT");
  });

  it("saveDraftContent with a stale expectedUpdatedAt throws ReportConflictError", async () => {
    const r = await draft();
    const saved = await s.saveDraftContent(A, r.id, { ...content, verdict: "one" }, null, r.updatedAt);
    expect(saved.content.verdict).toBe("one");
    await expect(s.saveDraftContent(A, r.id, { ...content, verdict: "two" }, null, r.updatedAt)).rejects.toBeInstanceOf(s.ReportConflictError);
    expect((await s.getMonthlyReport(A, aClient, "2026-11"))?.content.verdict).toBe("one");
  });

  it("edits a published report in place and keeps sentAt", async () => {
    const r = await draft();
    await s.publish(A, r.id, null);
    await s.markSent(A, r.id, ["a@x.test"]);
    const cur = (await s.getMonthlyReport(A, aClient, "2026-11"))!;
    const saved = await s.saveDraftContent(A, r.id, { ...content, verdict: "edited" }, null, cur.updatedAt);
    expect(saved.status).toBe("PUBLISHED");
    expect(saved.sentAt).not.toBeNull();
  });

  it("unpublish refuses a sent report", async () => {
    const r = await draft();
    await s.publish(A, r.id, null);
    await s.markSent(A, r.id, ["a@x.test"]);
    await expect(s.unpublish(A, r.id)).rejects.toThrow();
    const r2 = await draft("2026-10");
    await s.publish(A, r2.id, null);
    expect((await s.unpublish(A, r2.id)).status).toBe("DRAFT");
  });

  it("claimSend is atomic: one winner, release gives it back, markSent keeps the claimed sentAt", async () => {
    const r = await draft();
    expect(await s.claimSend(A, r.id)).toBe(false); // a draft can't be claimed
    await s.publish(A, r.id, null);
    expect(await s.claimSend(A, r.id)).toBe(true);
    expect(await s.claimSend(A, r.id)).toBe(false);
    await expect(s.claimSend(B, r.id)).rejects.toThrow("Forbidden");
    await s.releaseSend(A, r.id, "nope");
    let cur = (await s.getMonthlyReport(A, aClient, "2026-11"))!;
    expect(cur.sentAt).toBeNull();
    expect(cur.sendError).toBe("nope");
    expect(await s.claimSend(A, r.id)).toBe(true);
    const claimed = (await s.getMonthlyReport(A, aClient, "2026-11"))!.sentAt;
    await s.markSent(A, r.id, ["a@x.test"]);
    cur = (await s.getMonthlyReport(A, aClient, "2026-11"))!;
    expect(cur.sentAt).toBe(claimed);
    expect(cur.sentTo).toEqual(["a@x.test"]);
  });

  it("publish is a no-op when published; markSent needs PUBLISHED", async () => {
    const r = await draft();
    await expect(s.markSent(A, r.id, ["a@x.test"])).rejects.toThrow();
    const p1 = await s.publish(A, r.id, null);
    const p2 = await s.publish(A, r.id, null);
    expect(p2.publishedAt).toBe(p1.publishedAt);
  });

  it("latestPublished ignores drafts", async () => {
    await draft("2026-11");
    expect(await s.latestPublished(A, aClient)).toBeNull();
    const old = await draft("2026-09");
    await s.publish(A, old.id, null);
    expect(await s.latestPublished(A, aClient)).toEqual({ month: "2026-09" });
    expect(await s.latestPublished(B, aClient)).toBeNull();
    expect(await s.getPublishedContent(A, aClient, "2026-11")).toBeNull();
    expect((await s.getPublishedContent(A, aClient, "2026-09"))?.periodEnd).toBe("2026-11-30");
  });

  it("setDraftAi replaces content and AI meta on a draft, refuses published and other agencies", async () => {
    const r = await draft();
    const when = new Date("2026-12-06T10:00:00Z");
    const next = { ...content, verdict: "new" };
    const row = await s.setDraftAi(A, r.id, next, { aiDraftedAt: when, aiError: "boom", userId: null });
    expect(row.content.verdict).toBe("new");
    expect(row.aiError).toBe("boom");
    expect(row.aiDraftedAt).toBe(when.toISOString());
    await expect(s.setDraftAi(B, r.id, next, { aiDraftedAt: null, aiError: null, userId: null })).rejects.toThrow("Forbidden");
    await s.publish(A, r.id, null);
    await expect(s.setDraftAi(A, r.id, next, { aiDraftedAt: null, aiError: null, userId: null })).rejects.toThrow("Unpublish first");
  });
});
