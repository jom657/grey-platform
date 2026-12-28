jest.mock("node:dns/promises", () => ({ lookup: jest.fn() }));

import { lookup } from "node:dns/promises";
import { isPublicAddress, safeFetch } from "@/lib/video-editor/safe-fetch";

const dns = lookup as unknown as jest.Mock;
const ok = (body = "hi", init: ResponseInit = {}) => new Response(body, { status: 200, ...init });

beforeEach(() => {
  dns.mockReset();
  dns.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

test("private, loopback, link-local and metadata addresses are not public", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1"])
    expect(isPublicAddress(a)).toBe(false);
  for (const a of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) expect(isPublicAddress(a)).toBe(true);
});

test("plain http and internal host names are refused without a request", async () => {
  const fetchFn = jest.fn(async () => ok());
  await expect(safeFetch("http://acme.com/l.png", {}, fetchFn)).rejects.toThrow();
  await expect(safeFetch("https://localhost/l.png", {}, fetchFn)).rejects.toThrow();
  await expect(safeFetch("https://api.railway.internal/x", {}, fetchFn)).rejects.toThrow();
  await expect(safeFetch("https://169.254.169.254/latest", {}, fetchFn)).rejects.toThrow();
  expect(fetchFn).not.toHaveBeenCalled();
});

test("a public name that resolves to a private address is refused", async () => {
  dns.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
  const fetchFn = jest.fn(async () => ok());
  await expect(safeFetch("https://evil.example/l.png", {}, fetchFn)).rejects.toThrow();
  expect(fetchFn).not.toHaveBeenCalled();
});

test("redirects are followed by hand, each hop checked, at most 3", async () => {
  const fetchFn = jest
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://cdn.acme.com/l.png" } }))
    .mockResolvedValueOnce(ok("img"));
  const res = await safeFetch("https://acme.com/l.png", {}, fetchFn);
  expect(await res.text()).toBe("img");
  expect(fetchFn.mock.calls[0][1].redirect).toBe("manual");

  const toPrivate = jest.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://127.0.0.1/admin" } }));
  await expect(safeFetch("https://acme.com/l.png", {}, toPrivate)).rejects.toThrow();

  const loop = jest.fn(async () => new Response(null, { status: 302, headers: { location: "https://acme.com/again" } }));
  await expect(safeFetch("https://acme.com/l.png", {}, loop)).rejects.toThrow();
  expect(loop).toHaveBeenCalledTimes(4);
});
