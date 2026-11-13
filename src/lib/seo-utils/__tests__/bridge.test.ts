import { fetchGridReports, fetchGridSnapshots, SeoUtilsBridgeError, seoUtilsConfigured } from "@/lib/seo-utils/bridge";

const env = process.env;
beforeEach(() => {
  process.env = { ...env, SEO_UTILS_BRIDGE_URL: "https://bridge.test/", SEO_UTILS_BRIDGE_TOKEN: "tok" };
});
afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

it("is configured only with both the url and the token", () => {
  expect(seoUtilsConfigured()).toBe(true);
  delete process.env.SEO_UTILS_BRIDGE_TOKEN;
  expect(seoUtilsConfigured()).toBe(false);
  process.env.SEO_UTILS_BRIDGE_TOKEN = "tok";
  delete process.env.SEO_UTILS_BRIDGE_URL;
  expect(seoUtilsConfigured()).toBe(false);
});

it("asks for snapshots after the cursor with the bearer token, never cached", async () => {
  const f = jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response(JSON.stringify({ snapshots: [], nextAfter: null }), { status: 200 }));
  const out = await fetchGridSnapshots(5, 10);
  expect(out).toEqual({ snapshots: [], nextAfter: null });
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://bridge.test/grid/snapshots?after=5&limit=10");
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  expect(init.cache).toBe("no-store");
  expect(init.signal).toBeDefined();
});

it("lists reports", async () => {
  jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response(JSON.stringify({ reports: [{ id: 1, name: "A" }] }), { status: 200 }));
  expect(await fetchGridReports()).toEqual([{ id: 1, name: "A" }]);
});

it("throws SeoUtilsBridgeError with the status on a non-2xx answer", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "busy" }), { status: 503 }));
  await expect(fetchGridSnapshots(0)).rejects.toMatchObject({ name: "SeoUtilsBridgeError", status: 503, message: "busy" });
});

it("throws when not configured", async () => {
  delete process.env.SEO_UTILS_BRIDGE_URL;
  await expect(fetchGridReports()).rejects.toBeInstanceOf(SeoUtilsBridgeError);
});
