jest.mock("node:dns/promises", () => ({ lookup: jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]) }));
jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn() }));

import sharp from "sharp";
import { fetchFullImage } from "@/lib/photos/drive";
import { driveFileIdFromUrl, fetchLogoPng } from "@/lib/video-editor/logo-fetch";

const OWNER = { clientAccountId: "c1" };
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: "#0A2342" } }).png().toBuffer();
const imgRes = (buf: Buffer, type = "image/png") => new Response(new Uint8Array(buf), { headers: { "content-type": type } });

test("drive URL forms", () => {
  expect(driveFileIdFromUrl("https://drive.google.com/file/d/AbC123_x/view?usp=sharing")).toBe("AbC123_x");
  expect(driveFileIdFromUrl("https://drive.google.com/open?id=AbC123_x")).toBe("AbC123_x");
  expect(driveFileIdFromUrl("https://drive.google.com/uc?export=view&id=AbC123_x")).toBe("AbC123_x");
  expect(driveFileIdFromUrl("https://acme.com/logo.png")).toBeNull();
});

test("HTML page instead of an image → null", async () => {
  const fetchFn = jest.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
  expect(await fetchLogoPng("https://acme.com/logo", OWNER, fetchFn)).toBeNull();
});

test("404 → null", async () => {
  expect(await fetchLogoPng("https://acme.com/x.png", OWNER, jest.fn(async () => new Response("", { status: 404 })))).toBeNull();
});

test("network error → null", async () => {
  expect(await fetchLogoPng("https://acme.com/x.png", OWNER, jest.fn(async () => { throw new Error("ECONNRESET"); }))).toBeNull();
});

test("PNG in → PNG out, capped at 1200px", async () => {
  const out = await fetchLogoPng("https://acme.com/l.png", OWNER, jest.fn(async () => imgRes(await png(3000, 1000))));
  const meta = await sharp(out!).metadata();
  expect(meta.format).toBe("png");
  expect(meta.width).toBe(1200);
  expect(meta.hasAlpha).toBe(true);
});

test("small logo is not enlarged", async () => {
  const out = await fetchLogoPng("https://acme.com/l.png", OWNER, jest.fn(async () => imgRes(await png(189, 60))));
  expect((await sharp(out!).metadata()).width).toBe(189);
});

test("SVG logo is rasterised", async () => {
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="#C9A227"/></svg>`);
  const out = await fetchLogoPng("https://acme.com/l.svg", OWNER, jest.fn(async () => imgRes(svg, "image/svg+xml")));
  expect((await sharp(out!).metadata()).format).toBe("png");
});

test("Drive link goes through the Drive client, not HTTP", async () => {
  (fetchFullImage as jest.Mock).mockResolvedValue(await png(400, 200));
  const fetchFn = jest.fn();
  const out = await fetchLogoPng("https://drive.google.com/file/d/AbC123_x/view", OWNER, fetchFn);
  expect(fetchFullImage).toHaveBeenCalledWith("AbC123_x", OWNER);
  expect(fetchFn).not.toHaveBeenCalled();
  expect(out).not.toBeNull();
});

test("plain http or internal logo URLs are refused without a request", async () => {
  const fetchFn = jest.fn();
  expect(await fetchLogoPng("http://acme.com/l.png", OWNER, fetchFn)).toBeNull();
  expect(await fetchLogoPng("https://169.254.169.254/latest/meta-data", OWNER, fetchFn)).toBeNull();
  expect(fetchFn).not.toHaveBeenCalled();
});

test("an oversized body (by content-length) is refused before reading it", async () => {
  const body = jest.fn();
  const res = { ok: true, status: 200, headers: new Headers({ "content-type": "image/png", "content-length": String(20 * 1024 * 1024) }), arrayBuffer: body, body: null } as unknown as Response;
  expect(await fetchLogoPng("https://acme.com/big.png", OWNER, jest.fn(async () => res))).toBeNull();
  expect(body).not.toHaveBeenCalled();
});

test("a decompression bomb (huge pixel count) is refused", async () => {
  const bomb = await sharp({ create: { width: 8000, height: 8000, channels: 3, background: "#000000" } }).png().toBuffer();
  expect(await fetchLogoPng("https://acme.com/bomb.png", OWNER, jest.fn(async () => imgRes(bomb)))).toBeNull();
});

test("empty margins around the logo are trimmed", async () => {
  const mark = await sharp({ create: { width: 300, height: 80, channels: 4, background: "#36B2AB" } }).png().toBuffer();
  const padded = await sharp({ create: { width: 900, height: 900, channels: 4, background: "#FFFFFF" } })
    .composite([{ input: mark, left: 300, top: 410 }]).png().toBuffer();
  const out = await fetchLogoPng("https://acme.com/l.png", OWNER, jest.fn(async () => imgRes(padded)));
  const meta = await sharp(out!).metadata();
  expect(meta.width).toBeLessThan(400);
  expect(meta.height).toBeLessThan(150);
});
