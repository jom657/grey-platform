/** @jest-environment node */
/** Downloading a file of a website build: our team only. The database is in memory. */
import { createFakeDb } from "@/lib/websites/__tests__/fake-db";

const mockDb = createFakeDb();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockDb.client }));
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));

import { GET } from "../route";

const get = (fileId: string, query = "") => GET(new Request(`http://x${query}`), { params: Promise.resolve({ fileId }) });
const as = (id: string | null) => auth.mockResolvedValue(id ? { user: { id, role: "ADMIN" } } : null);
const reads = () => mockDb.calls.filter((c) => c.model !== "user");
const disposition = (res: Response) => res.headers.get("content-disposition")!;

const MODULES = process.env.PLATFORM_ENABLED_MODULES;
beforeEach(() => {
  mockDb.clear();
  jest.clearAllMocks();
  process.env.PLATFORM_ENABLED_MODULES = "websites";
  const user = (id: string, role: string, isActive = true, agencyId: string | null = null) =>
    mockDb.add("user", { id, name: id, email: `${id}@example.test`, role, isActive, agencyId });
  user("member", "MEMBER");
  user("owner", "AGENCY", true, "a1");
  user("house", "AGENCY", true, "agency_magnet");
  user("client", "CLIENT");
  user("switched-off", "ADMIN", false);
  const file = (id: string, name: string, mimeType: string, body: string) =>
    mockDb.add("websiteFile", { id, name, mimeType, size: body.length, data: Buffer.from(body) });
  file("csv", "report.csv", "text/csv", "a,b\n1,2\n");
  file("png", "hero.png", "image/png", "png");
  file("jpg", "hero.jpg", "image/jpeg", "jpg");
  file("webp", "hero.webp", "image/webp", "webp");
  file("svg", "logo.svg", "image/svg+xml", "<svg><script>x</script></svg>");
  file("html", "page.html", "text/html", "<script>x</script>");
  file("odd", 'x"\r\nSet-Cookie: a=b', "text/html\r\nX-Bad: 1", "odd");
  as("member");
});
afterAll(() => {
  if (MODULES === undefined) delete process.env.PLATFORM_ENABLED_MODULES;
  else process.env.PLATFORM_ENABLED_MODULES = MODULES;
});

async function expectNotFound(res: Response) {
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Not found" });
}

describe("GET /api/websites/files/[fileId]", () => {
  it.each([
    ["an agency owner", "owner"],
    ["Magnet Marketing's own agency login", "house"],
    ["a client", "client"],
    ["a switched-off admin", "switched-off"],
    ["a signed-out visitor", null],
  ])("tells %s nothing, without reading the id or a file", async (_who, id) => {
    as(id);
    const params = jest.fn();
    await expectNotFound(await GET(new Request("http://x"), { get params() { params(); return Promise.resolve({ fileId: "csv" }); } }));
    expect(params).not.toHaveBeenCalled();
    expect(reads()).toEqual([]);
  });

  it("tells our team nothing while the module is off", async () => {
    process.env.PLATFORM_ENABLED_MODULES = "";
    await expectNotFound(await get("csv"));
    expect(reads()).toEqual([]);
  });

  it("404s for an unknown file", async () => {
    await expectNotFound(await get("nope"));
  });

  it.each([["empty", ""], ["too long", "x".repeat(65)]])("404s for an %s id without a database read", async (_case, id) => {
    await expectNotFound(await get(id));
    expect(reads()).toEqual([]);
  });

  it("gives a MEMBER the file as a download that is never sniffed or cached, reading only that one", async () => {
    const res = await get("csv");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv");
    expect(disposition(res)).toBe(`attachment; filename="report.csv"; filename*=UTF-8''report.csv`);
    expect(res.headers.get("content-length")).toBe("8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.text()).toBe("a,b\n1,2\n");
    expect(reads()).toEqual([expect.objectContaining({ model: "websiteFile", method: "findUnique", args: expect.objectContaining({ where: { id: "csv" } }) })]);
  });

  it("opens a png inline only with ?inline=1", async () => {
    expect(disposition(await get("png", "?inline=1"))).toBe(`inline; filename="hero.png"; filename*=UTF-8''hero.png`);
    expect(disposition(await get("png"))).toMatch(/^attachment;/);
    expect(disposition(await get("png", "?inline=true"))).toMatch(/^attachment;/);
  });

  it("opens a jpeg and a webp inline too", async () => {
    expect(disposition(await get("jpg", "?inline=1"))).toMatch(/^inline; filename="hero.jpg"/);
    expect(disposition(await get("webp", "?inline=1"))).toMatch(/^inline; filename="hero.webp"/);
  });

  it.each(["html", "svg"])("%s, which can hold a script, is a download even with ?inline=1", async (id) => {
    const res = await get(id, "?inline=1");
    expect(disposition(res)).toMatch(/^attachment;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("a name with quotes and line breaks, or an odd type, can't break out of a header", async () => {
    const res = await get("odd", "?inline=1");
    expect(res.status).toBe(200);
    expect(disposition(res)).toBe(`attachment; filename="file"; filename*=UTF-8''x%22%0D%0ASet-Cookie%3A%20a%3Db`);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-bad")).toBeNull();
  });
});
