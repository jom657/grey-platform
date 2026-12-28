// wpCreateDraft: a draft post or page through wpFetch, which keeps the outbound guard.
const lookup: jest.Mock = jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));
import { WpNotDraftError, wpCreateDraft, wpUpdateDraft } from "@/lib/wordpress/client";
import { OutboundBlockedError } from "@/lib/platform/outbound";

const creds = { siteUrl: "https://site.test", username: "u", appPassword: "p w" };
const ENV = { ...process.env };
let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  process.env = { ...ENV, OUTBOUND_MODE: "live" };
  fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: 12 }), { status: 201 }));
});
afterEach(() => fetchSpy.mockRestore());
afterAll(() => {
  process.env = ENV;
});

describe("wpCreateDraft", () => {
  it("posts a draft to /posts and returns the edit link", async () => {
    const r = await wpCreateDraft(creds, { type: "post", title: "Title", html: "<p>Hi</p>" });
    expect(r).toEqual({ id: 12, editUrl: "https://site.test/wp-admin/post.php?post=12&action=edit" });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://site.test/wp-json/wp/v2/posts");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ status: "draft", title: "Title", content: "<p>Hi</p>" });
  });

  it("a page goes to /pages", async () => {
    await wpCreateDraft(creds, { type: "page", title: "About", html: "<p>x</p>" });
    expect(fetchSpy.mock.calls[0][0]).toBe("https://site.test/wp-json/wp/v2/pages");
    expect(JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string).status).toBe("draft");
  });

  it("throws when WordPress answers without a numeric post id", async () => {
    for (const body of [{}, { id: "12" }, { id: 1.5 }, { code: "rest_cannot_create" }]) {
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 201 }));
      await expect(wpCreateDraft(creds, { type: "post", title: "T", html: "x" })).rejects.toThrow(
        "WordPress returned no post id",
      );
    }
  });

  it("under off throws OutboundBlockedError before any request, even with AGENTS=on", async () => {
    process.env.OUTBOUND_MODE = "off";
    process.env.AGENTS = "on";
    await expect(wpCreateDraft(creds, { type: "post", title: "T", html: "x" })).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("wpUpdateDraft", () => {
  const reply = (status: string) => new Response(JSON.stringify({ id: 5, status }), { status: 200 });

  it("update refuses a published post", async () => {
    for (const status of ["publish", "future", "private", "trash"]) {
      fetchSpy.mockReset().mockResolvedValueOnce(reply(status));
      await expect(wpUpdateDraft(creds, { type: "post", id: "5", title: "T" })).rejects.toBeInstanceOf(WpNotDraftError);
      expect(fetchSpy).toHaveBeenCalledTimes(1); // only the read, never a write
    }
  });

  it("update keeps status draft", async () => {
    fetchSpy.mockReset().mockResolvedValueOnce(reply("pending")).mockResolvedValueOnce(reply("draft"));
    const r = await wpUpdateDraft(creds, { type: "page", id: "5", html: "<p>New</p>" });
    expect(r).toEqual({ id: 5, editUrl: "https://site.test/wp-admin/post.php?post=5&action=edit" });
    const [getUrl] = fetchSpy.mock.calls[0] as [string];
    expect(getUrl).toBe("https://site.test/wp-json/wp/v2/pages/5?context=edit");
    const [url, init] = fetchSpy.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("https://site.test/wp-json/wp/v2/pages/5");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ status: "draft", content: "<p>New</p>" });
  });

  it("update under off throws OutboundBlockedError before any request", async () => {
    process.env.OUTBOUND_MODE = "off";
    process.env.AGENTS = "on";
    await expect(wpUpdateDraft(creds, { type: "post", id: "5", title: "T" })).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
