// Report links with a mocked prisma (the real database is in notes.integration.test.ts).
type Row = { id: string; clientAccountId: string; agencyId: string; tokenHash: string; createdById: string; createdAt: Date; expiresAt: Date | null; revokedAt: Date | null };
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
      updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: { revokedAt: Date } }) => {
        for (const r of rows) if (r.id === where.id && !r.revokedAt) r.revokedAt = data.revokedAt;
        return { count: 1 };
      }),
    },
  },
}));

import { issueReportLink, resolveReportLink, revokeReportLinkById, listReportLinks } from "../links";

const tokenOf = (url: string) => url.split("/r/")[1];

beforeEach(() => {
  rows.length = 0;
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com/";
});

describe("report links", () => {
  it("an issued token resolves to its client and agency", async () => {
    const { url } = await issueReportLink("c1", "a1", "u1", null);
    expect(url.startsWith("https://app.example.com/r/")).toBe(true);
    expect(await resolveReportLink(tokenOf(url))).toEqual({ clientAccountId: "c1", agencyId: "a1" });
  });

  it("stores a hash, never the token", async () => {
    const { url } = await issueReportLink("c1", "a1", "u1", null);
    const token = tokenOf(url);
    expect(rows[0].tokenHash).not.toBe(token);
    expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(token.length).toBeGreaterThanOrEqual(43);
  });

  it("a revoked link returns null", async () => {
    const { id, url } = await issueReportLink("c1", "a1", "u1", null);
    await revokeReportLinkById(id);
    expect(await resolveReportLink(tokenOf(url))).toBeNull();
  });

  it("an expired link returns null, an unexpired one resolves", async () => {
    const now = new Date("2026-12-04T00:00:00Z");
    const past = await issueReportLink("c1", "a1", "u1", new Date("2026-12-03T00:00:00Z"));
    const future = await issueReportLink("c1", "a1", "u1", new Date("2026-12-10T00:00:00Z"));
    expect(await resolveReportLink(tokenOf(past.url), now)).toBeNull();
    expect(await resolveReportLink(tokenOf(future.url), now)).not.toBeNull();
  });

  it("a random token returns null", async () => {
    await issueReportLink("c1", "a1", "u1", null);
    expect(await resolveReportLink("not-a-real-token")).toBeNull();
    expect(await resolveReportLink("")).toBeNull();
  });

  it("lists links without any token or hash", async () => {
    await issueReportLink("c1", "a1", "u1", null);
    const [first] = await listReportLinks("a1", "c1");
    expect(first).toBeDefined();
  });

  it("lists only the given agency's links for the client", async () => {
    await issueReportLink("c1", "a1", "u1", null);
    // A stale row from before the client moved agency.
    await issueReportLink("c1", "a2", "u2", null);
    expect(await listReportLinks("a1", "c1")).toHaveLength(1);
    expect(await listReportLinks("a3", "c1")).toEqual([]);
  });
});
