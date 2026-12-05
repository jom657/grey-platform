// Report links with a mocked prisma (the real database is in notes.integration.test.ts).
type Row = { id: string; clientAccountId: string; agencyId: string; tokenHash: string; tokenEnc?: string | null; createdById: string; createdAt: Date; expiresAt: Date | null; revokedAt: Date | null };
const rows: Row[] = [];

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientReportLink: {
      create: jest.fn(async ({ data }: { data: Omit<Row, "id" | "createdAt" | "revokedAt"> }) => {
        const row = { id: `l${rows.length + 1}`, createdAt: new Date(), revokedAt: null, ...data };
        rows.push(row);
        return { id: row.id };
      }),
      findUnique: jest.fn(async ({ where }: { where: { tokenHash?: string; id?: string } }) =>
        rows.find((r) => (where.tokenHash ? r.tokenHash === where.tokenHash : r.id === where.id)) ?? null),
      findMany: jest.fn(async ({ where }: { where: { agencyId: string; clientAccountId: string } }) =>
        rows.filter((r) => r.agencyId === where.agencyId && r.clientAccountId === where.clientAccountId)),
      findFirst: jest.fn(async ({ where }: { where: { agencyId: string; clientAccountId: string } }) =>
        rows
          .filter((r) => r.agencyId === where.agencyId && r.clientAccountId === where.clientAccountId && r.tokenEnc != null && r.revokedAt === null && r.expiresAt === null)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null),
      updateMany: jest.fn(async ({ where, data }: { where: any; data: { revokedAt?: Date; expiresAt?: Date } }) => {
        let count = 0;
        for (const r of rows) {
          if (where.id && typeof where.id === "string") { if (r.id !== where.id) continue; }
          if (where.id?.not && r.id === where.id.not) continue;
          if (where.agencyId && r.agencyId !== where.agencyId) continue;
          if (where.clientAccountId && r.clientAccountId !== where.clientAccountId) continue;
          if (where.revokedAt === null && r.revokedAt) continue;
          if (where.OR) {
            const ok = where.OR.some((c: any) => (c.expiresAt === null ? r.expiresAt === null : c.expiresAt?.gt ? r.expiresAt !== null && r.expiresAt > c.expiresAt.gt : false));
            if (!ok) continue;
          }
          if (data.revokedAt) r.revokedAt = data.revokedAt;
          if (data.expiresAt) r.expiresAt = data.expiresAt;
          count++;
        }
        return { count };
      }),
    },
  },
}));

import { decryptKey } from "@/lib/agents/security/crypto";
import { issueReportLink, resolveReportLink, revokeReportLinkById, listReportLinks, currentReportLink, expireOtherLinks, ROTATION_GRACE_DAYS } from "../links";

const tokenOf = (url: string) => url.split("/r/")[1];

beforeEach(() => {
  process.env.AGENT_ENCRYPTION_KEY = "ab".repeat(32);
  delete process.env.AGENT_ENCRYPTION_KEYS;
  rows.length = 0;
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com/";
});

describe("report links", () => {
  it("an issued token resolves to its client and agency", async () => {
    const { url } = await issueReportLink("c1", "a1", "u1");
    expect(url.startsWith("https://app.example.com/r/")).toBe(true);
    expect(await resolveReportLink(tokenOf(url))).toEqual({ clientAccountId: "c1", agencyId: "a1" });
  });

  it("stores a hash, never the token", async () => {
    const { url } = await issueReportLink("c1", "a1", "u1");
    const token = tokenOf(url);
    expect(rows[0].tokenHash).not.toBe(token);
    expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(token.length).toBeGreaterThanOrEqual(43);
  });

  it("a revoked link returns null", async () => {
    const { id, url } = await issueReportLink("c1", "a1", "u1");
    await revokeReportLinkById(id);
    expect(await resolveReportLink(tokenOf(url))).toBeNull();
  });

  it("a random token returns null", async () => {
    await issueReportLink("c1", "a1", "u1");
    expect(await resolveReportLink("not-a-real-token")).toBeNull();
    expect(await resolveReportLink("")).toBeNull();
  });

  it("lists links without any token or hash", async () => {
    await issueReportLink("c1", "a1", "u1");
    const [first] = await listReportLinks("a1", "c1");
    expect(first).toBeDefined();
  });

  it("lists only the given agency's links for the client", async () => {
    await issueReportLink("c1", "a1", "u1");
    // A stale row from before the client moved agency.
    await issueReportLink("c1", "a2", "u2");
    expect(await listReportLinks("a1", "c1")).toHaveLength(1);
    expect(await listReportLinks("a3", "c1")).toEqual([]);
  });

  it("issueReportLink stores tokenEnc that decrypts to the token in the url", async () => {
    const { url } = await issueReportLink("c1", "a1", "u1");
    expect(rows[0].tokenEnc).toBeTruthy();
    expect(rows[0].expiresAt).toBeNull();
    expect(decryptKey(rows[0].tokenEnc as string)).toBe(tokenOf(url));
    expect(rows[0].tokenEnc).not.toContain(tokenOf(url));
  });

  it("currentReportLink returns the newest active link with tokenEnc and skips rows with expiresAt, revokedAt or no tokenEnc", async () => {
    const old = await issueReportLink("c1", "a1", "u1");
    const newest = await issueReportLink("c1", "a1", "u1");
    const expired = await issueReportLink("c1", "a1", "u1");
    const revoked = await issueReportLink("c1", "a1", "u1");
    const legacy = await issueReportLink("c1", "a1", "u1");
    const at = (id: string, d: number) => { rows.find((r) => r.id === id)!.createdAt = new Date(2026, 11, d); };
    at(old.id, 1); at(newest.id, 2); at(expired.id, 3); at(revoked.id, 4); at(legacy.id, 5);
    rows.find((r) => r.id === expired.id)!.expiresAt = new Date("2027-01-01");
    rows.find((r) => r.id === revoked.id)!.revokedAt = new Date();
    rows.find((r) => r.id === legacy.id)!.tokenEnc = null;
    const cur = await currentReportLink("a1", "c1");
    expect(cur?.id).toBe(newest.id);
    expect(cur?.url).toBe(newest.url);
    expect(await currentReportLink("a2", "c1")).toBeNull();
  });

  it("currentReportLink returns null when decryption fails", async () => {
    await issueReportLink("c1", "a1", "u1");
    rows[0].tokenEnc = "garbage";
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await currentReportLink("a1", "c1")).toBeNull();
    spy.mockRestore();
  });

  it("expireOtherLinks sets expiresAt to now+30d on other active links, legacy included, and leaves keepId and an earlier expiry alone", async () => {
    const now = new Date("2026-12-06T00:00:00Z");
    const keep = await issueReportLink("c1", "a1", "u1");
    const other = await issueReportLink("c1", "a1", "u1");
    const legacy = await issueReportLink("c1", "a1", "u1");
    const early = await issueReportLink("c1", "a1", "u1");
    const revoked = await issueReportLink("c1", "a1", "u1");
    const earlyAt = new Date("2026-12-10T00:00:00Z");
    const row = (id: string) => rows.find((r) => r.id === id)!;
    row(legacy.id).tokenEnc = null;
    row(early.id).expiresAt = earlyAt;
    row(revoked.id).revokedAt = new Date("2026-12-01");
    const n = await expireOtherLinks("a1", "c1", keep.id, now);
    const expected = new Date(now.getTime() + ROTATION_GRACE_DAYS * 86_400_000);
    expect(n).toBe(2);
    expect(row(other.id).expiresAt).toEqual(expected);
    expect(row(legacy.id).expiresAt).toEqual(expected);
    expect(row(keep.id).expiresAt).toBeNull();
    expect(row(early.id).expiresAt).toEqual(earlyAt);
    expect(row(revoked.id).expiresAt).toBeNull();
  });

  it("resolveReportLink returns null 30 days after rotation", async () => {
    const now = new Date("2026-12-06T00:00:00Z");
    const keep = await issueReportLink("c1", "a1", "u1");
    const old = await issueReportLink("c1", "a1", "u1");
    await expireOtherLinks("a1", "c1", keep.id, now);
    const day = 86_400_000;
    expect(await resolveReportLink(tokenOf(old.url), new Date(now.getTime() + 29 * day))).not.toBeNull();
    expect(await resolveReportLink(tokenOf(old.url), new Date(now.getTime() + 30 * day + 1))).toBeNull();
    expect(await resolveReportLink(tokenOf(keep.url), new Date(now.getTime() + 400 * day))).not.toBeNull();
  });
});
