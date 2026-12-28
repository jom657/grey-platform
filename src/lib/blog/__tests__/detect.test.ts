// "Detect from site" reads the website the agency typed: public hosts only, stylesheets included.
const lookup: jest.Mock = jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));

import { detectSiteBrand } from "@/lib/blog/template/detect";

const HOME = `<style>:root{--e-global-color-primary:#231129;--e-global-color-accent:#FFC30C}</style>
<link rel="stylesheet" href="http://169.254.169.254/style.css"><link rel="stylesheet" href="/global.css">`;
const html = (body: string) => new Response(body, { status: 200 });
let f: jest.SpyInstance;
beforeEach(() => {
  f = jest.spyOn(global, "fetch").mockImplementation(async (url) => html(String(url).endsWith(".css") ? "" : HOME));
});
afterEach(() => f.mockRestore());
const fetched = () => f.mock.calls.map(([url]) => String(url));

it("reads a public site, but not a stylesheet it links on an inside address", async () => {
  expect(await detectSiteBrand("acme.com")).toMatchObject({ dark: "#231129", accent: "#FFC30C" });
  expect(fetched()).toEqual(["https://acme.com", "https://acme.com/global.css"]);
});

it("http to https and www redirects still load", async () => {
  f.mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://www.acme.com/" } }));
  expect((await detectSiteBrand("http://acme.com")).accent).toBe("#FFC30C");
  expect(fetched().slice(0, 2)).toEqual(["http://acme.com", "https://www.acme.com/"]);
});

it("an inside address, or a site that redirects to one, is never read", async () => {
  await expect(detectSiteBrand("http://127.0.0.1:3000")).rejects.toThrow("Couldn't load");
  lookup.mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);
  await expect(detectSiteBrand("acme.com")).rejects.toThrow("Couldn't load");
  expect(f).not.toHaveBeenCalled();
  f.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://localhost:6379/" } }));
  await expect(detectSiteBrand("acme.com")).rejects.toThrow("Couldn't load");
  expect(f).toHaveBeenCalledTimes(1);
});
