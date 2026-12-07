// Work items, plan and hidden items against a real platform_* database with the canary agencies.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const PREFIX = "CANARY_WORK_TEST_";

run("work items, plan and hidden items against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, w: typeof import("../work-items");
  let A: string, B: string, aClient: string, authorId: string;
  // Dates below sit in this month or last month relative to DEC (the add window).
  const DEC = new Date("2026-12-10T12:00:00Z");

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    w = await import("../work-items");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    aClient = (await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: A }, select: { id: true } })).id;
    authorId = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    await cleanup();
  });

  async function cleanup() {
    await prisma.clientWorkItem.deleteMany({ where: { title: { startsWith: PREFIX } } });
    await prisma.clientPlan.deleteMany({ where: { clientAccountId: aClient } });
    await prisma.clientWorkHidden.deleteMany({ where: { refId: { startsWith: PREFIX } } });
  }

  afterAll(async () => {
    if (!prisma) return;
    await cleanup();
    await prisma.$disconnect();
  });

  it("adds an item, lists it in its month only, newest first", async () => {
    const { id } = await w.addWorkItem(A, aClient, { doneOn: "2026-12-01", title: `${PREFIX}dec` }, authorId, DEC);
    await w.addWorkItem(A, aClient, { doneOn: "2026-11-30", title: `${PREFIX}nov` }, authorId, DEC);
    const dec = await w.listWorkItems(A, aClient, "2026-12");
    const mine = dec.filter((i) => i.title.startsWith(PREFIX));
    expect(mine.map((i) => i.title)).toEqual([`${PREFIX}dec`]);
    expect(mine[0]).toEqual({ id, doneOn: "2026-12-01", title: `${PREFIX}dec`, url: null });
  });

  it("agency B can't list or delete A's items", async () => {
    const { id } = await w.addWorkItem(A, aClient, { doneOn: "2026-12-02", title: `${PREFIX}private`, url: "https://x.test" }, authorId, DEC);
    expect(await w.listWorkItems(B, aClient, "2026-12")).toEqual([]);
    expect(await w.deleteWorkItemFor(B, id)).toBe(false);
    expect(await prisma.clientWorkItem.count({ where: { id } })).toBe(1);
    expect(await w.deleteWorkItemFor(A, id)).toBe(true);
    await expect(w.addWorkItem(B, aClient, { doneOn: "2026-12-02", title: `${PREFIX}x` }, authorId, DEC)).rejects.toThrow("Forbidden");
  });

  it("normalizes links", () => {
    expect(() => w.normalizeWorkUrl("javascript:alert(1)")).toThrow("Links must start with http:// or https://");
    expect(() => w.normalizeWorkUrl("example.com")).toThrow("Links must start with http:// or https://");
    expect(w.normalizeWorkUrl(" https://x.test/a ")).toBe("https://x.test/a");
    expect(w.normalizeWorkUrl("")).toBeNull();
    expect(w.normalizeWorkUrl(null)).toBeNull();
  });

  it("refuses a long title, a long plan and a future date", async () => {
    await expect(w.addWorkItem(A, aClient, { doneOn: "2026-12-01", title: "x".repeat(201) }, authorId, DEC)).rejects.toThrow();
    await expect(w.addWorkItem(A, aClient, { doneOn: "2026-12-01", title: "   " }, authorId, DEC)).rejects.toThrow();
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await expect(w.addWorkItem(A, aClient, { doneOn: tomorrow, title: `${PREFIX}future` }, authorId)).rejects.toThrow();
    await expect(w.addWorkItem(A, aClient, { doneOn: "2026-02-30", title: `${PREFIX}bad` }, authorId, DEC)).rejects.toThrow();
    await expect(w.setPlan(A, aClient, "x".repeat(2001), authorId)).rejects.toThrow();
  });

  it("keeps one plan row, deletes on blank, and hides it from B", async () => {
    await w.setPlan(A, aClient, "First", authorId);
    await w.setPlan(A, aClient, "Second", authorId);
    expect(await prisma.clientPlan.count({ where: { clientAccountId: aClient } })).toBe(1);
    expect((await w.getPlan(A, aClient))?.body).toBe("Second");
    expect(await w.getPlan(B, aClient)).toBeNull();
    await expect(w.setPlan(B, aClient, "nope", authorId)).rejects.toThrow("Forbidden");
    await w.setPlan(A, aClient, "  ", authorId);
    expect(await w.getPlan(A, aClient)).toBeNull();
  });

  it("hides and unhides automatic items; B is forbidden", async () => {
    const ref = `${PREFIX}p1`;
    await w.setHidden(A, aClient, "BLOG_POST", ref, true, authorId);
    await w.setHidden(A, aClient, "BLOG_POST", ref, true, authorId);
    expect((await w.listHidden(A, aClient)).has(`BLOG_POST:${ref}`)).toBe(true);
    expect((await w.listHidden(B, aClient)).size).toBe(0);
    await expect(w.setHidden(B, aClient, "BLOG_POST", ref, true, authorId)).rejects.toThrow("Forbidden");
    await w.setHidden(A, aClient, "BLOG_POST", ref, false, authorId);
    expect((await w.listHidden(A, aClient)).has(`BLOG_POST:${ref}`)).toBe(false);
  });
});
