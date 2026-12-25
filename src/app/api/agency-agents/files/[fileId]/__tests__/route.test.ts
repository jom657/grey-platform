/** @jest-environment node */
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));

type File = { id: string; name: string; mimeType: string; data: Buffer; chat?: { access: string } };
const FILES: Record<string, File[]> = {
  A: [
    { id: "fA", name: "report.csv", mimeType: "text/csv", data: Buffer.from("a,b\n1,2\n") },
    { id: "fPng", name: "hero.png", mimeType: "image/png", data: Buffer.from("png") },
    { id: "fHtml", name: "page.html", mimeType: "text/html", data: Buffer.from("<script>x</script>") },
    { id: "fOdd", name: 'x"\r\nSet-Cookie: a=b', mimeType: "text/html\r\nX-Bad: 1", data: Buffer.from("odd") },
    { id: "fTeam", name: "team.png", mimeType: "image/png", data: Buffer.from("team"), chat: { access: "TEAM" } },
  ],
};
const tenantDb = jest.fn((agencyId: string) => ({
  agentFile: {
    // Applies the whole filter, the one on the file's chat included (an AGENCY chat unless it says so).
    findFirst: jest.fn(async (a: { where: { id: string; chat?: { access: string } } }) =>
      (FILES[agencyId] ?? []).find((f) => f.id === a.where.id && (!a.where.chat || (f.chat?.access ?? "AGENCY") === a.where.chat.access)) ?? null,
    ),
  },
  // No live team work here; chat-read.test.ts covers the image of a live team action.
  agentProposal: { findMany: async () => [] },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

import { GET } from "../route";

const ctx = (fileId: string) => ({ params: Promise.resolve({ fileId }) });
const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };
const memberViewingA = { viewer: "team", userId: "t1", agencyId: "A", teamRole: "MEMBER", canWrite: false };
const adminInA = { viewer: "team", userId: "t2", agencyId: "A", teamRole: "ADMIN", canWrite: true };

beforeEach(() => jest.clearAllMocks());

describe("GET /api/agency-agents/files/[fileId]", () => {
  it("404s without a portal session (a CLIENT session gets null from portalAuth)", async () => {
    portalAuth.mockResolvedValue(null);
    const res = await GET(new Request("http://x"), ctx("fA"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(tenantDb).not.toHaveBeenCalled();
  });

  it("404s for another agency's file, looked up through that agency's tenantDb", async () => {
    portalAuth.mockResolvedValue(staffB);
    const res = await GET(new Request("http://x"), ctx("fA"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(tenantDb).toHaveBeenCalledWith("B");
  });

  it("404s for a file of a team chat of the agency's own, whatever the request says", async () => {
    for (const me of [staffA, staffB]) {
      portalAuth.mockResolvedValue(me);
      for (const url of ["http://x", "http://x?inline=1", "http://x?access=TEAM&viewer=team"]) {
        const res = await GET(new Request(url), ctx("fTeam"));
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "Not found" });
      }
    }
  });

  it("opens files of both levels for our team, a MEMBER included", async () => {
    for (const me of [adminInA, memberViewingA]) {
      portalAuth.mockResolvedValue(me);
      for (const id of ["fA", "fTeam"]) expect((await GET(new Request("http://x"), ctx(id))).status).toBe(200);
    }
  });

  it("serves the file as an attachment with nosniff and no caching (a read-only team viewer too)", async () => {
    for (const me of [staffA, memberViewingA]) {
      portalAuth.mockResolvedValue(me);
      const res = await GET(new Request("http://x"), ctx("fA"));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/csv");
      expect(res.headers.get("content-disposition")).toBe(`attachment; filename="report.csv"; filename*=UTF-8''report.csv`);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.text()).toBe("a,b\n1,2\n");
    }
  });

  it("an odd stored name or mime type can't inject a header", async () => {
    portalAuth.mockResolvedValue(staffA);
    const res = await GET(new Request("http://x"), ctx("fOdd"));
    expect(res.status).toBe(200);
    const cd = res.headers.get("content-disposition")!;
    expect(cd).toMatch(/^attachment; filename="file"; filename\*=UTF-8''/);
    expect(cd).not.toMatch(/[\r\n"]Set-Cookie/);
    expect(cd).toContain("%0D%0ASet-Cookie");
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-bad")).toBeNull();
  });

  it("inline only for raster images", async () => {
    portalAuth.mockResolvedValue(staffA);
    const png = await GET(new Request("http://x?inline=1"), ctx("fPng"));
    expect(png.headers.get("content-disposition")).toBe(`inline; filename="hero.png"; filename*=UTF-8''hero.png`);
    expect(png.headers.get("x-content-type-options")).toBe("nosniff");
    const plain = await GET(new Request("http://x"), ctx("fPng"));
    expect(plain.headers.get("content-disposition")).toMatch(/^attachment;/);
    const html = await GET(new Request("http://x?inline=1"), ctx("fHtml"));
    expect(html.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(html.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
