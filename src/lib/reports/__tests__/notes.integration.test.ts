// Report notes and links against a real platform_* database with the canary agencies seeded.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const PREFIX = "CANARY_NOTES_TEST_";

run("report notes and links against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, notes: typeof import("../notes"), links: typeof import("../links");
  let A: string, B: string, aClient: string, bClient: string, authorId: string;

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    notes = await import("../notes");
    links = await import("../links");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    aClient = (await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: A }, select: { id: true } })).id;
    bClient = (await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: B }, select: { id: true } })).id;
    authorId = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.clientReportNote.deleteMany({ where: { body: { startsWith: PREFIX }, clientAccount: { agencyId: { in: [A, B] } } } });
    await prisma.clientReportLink.deleteMany({ where: { createdById: PREFIX, agencyId: { in: [A, B] } } });
    await prisma.$disconnect();
  });

  it("adds and lists a note for the agency's own client", async () => {
    const { id } = await notes.addReportNote(A, aClient, "2026-11", `${PREFIX}own`, authorId);
    const list = await notes.listReportNotes(A, aClient, "2026-11");
    expect(list.some((n) => n.id === id && n.body === `${PREFIX}own`)).toBe(true);
  });

  it("agency B can't add a note to A's client, and nothing is written", async () => {
    await expect(notes.addReportNote(B, aClient, "2026-11", `${PREFIX}cross`, authorId)).rejects.toThrow("Forbidden");
    expect(await prisma.clientReportNote.count({ where: { body: `${PREFIX}cross` } })).toBe(0);
  });

  it("agency B can't read or delete A's notes", async () => {
    const { id } = await notes.addReportNote(A, aClient, "2026-10", `${PREFIX}private`, authorId);
    expect(await notes.listReportNotes(B, aClient, "2026-10")).toEqual([]);
    expect(await notes.deleteReportNoteFor(B, id)).toBe(false);
    expect(await prisma.clientReportNote.count({ where: { id } })).toBe(1);
    expect(await notes.deleteReportNoteFor(A, id)).toBe(true);
  });

  it("rejects a bad month and bad bodies", async () => {
    await expect(notes.addReportNote(A, aClient, "2026-13", "x", authorId)).rejects.toThrow();
    await expect(notes.addReportNote(A, aClient, "2026-1", "x", authorId)).rejects.toThrow();
    await expect(notes.addReportNote(A, aClient, "2026-11", "   ", authorId)).rejects.toThrow();
    await expect(notes.addReportNote(A, aClient, "2026-11", "x".repeat(5001), authorId)).rejects.toThrow();
  });

  it("issues, resolves and revokes a link in the real database", async () => {
    const { id, url } = await links.issueReportLink(bClient, B, PREFIX, null);
    const token = url.split("/r/")[1];
    expect(await links.resolveReportLink(token)).toEqual({ clientAccountId: bClient, agencyId: B });
    const stored = await prisma.clientReportLink.findUniqueOrThrow({ where: { id } });
    expect(stored.tokenHash).not.toBe(token);
    await links.revokeReportLinkById(id);
    expect(await links.resolveReportLink(token)).toBeNull();
  });
});
