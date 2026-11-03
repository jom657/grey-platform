import { publicMediaUrl, signMediaToken, verifyMediaToken } from "@/lib/meta/public-media";

beforeEach(() => {
  process.env.AUTH_SECRET = "s";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
});

test("round-trips kind and id", () => {
  expect(verifyMediaToken(signMediaToken({ kind: "video", id: "v1" }))).toEqual({ kind: "video", id: "v1" });
});

test("rejects after one hour", () => {
  const now = Date.now();
  const t = signMediaToken({ kind: "image", id: "p1" }, now);
  expect(verifyMediaToken(t, now + 3600_000 + 1)).toBeNull();
});

test("rejects a tampered token", () => {
  const t = signMediaToken({ kind: "video", id: "v1" });
  expect(verifyMediaToken((t[0] === "a" ? "b" : "a") + t.slice(1))).toBeNull();
});

test("a video token never verifies as an image of the same id", () => {
  const t = signMediaToken({ kind: "video", id: "v1" });
  const [payload, sig] = t.split(".");
  const o = JSON.parse(Buffer.from(payload, "base64url").toString());
  const swapped = Buffer.from(JSON.stringify({ ...o, k: "image" })).toString("base64url");
  expect(verifyMediaToken(`${swapped}.${sig}`)).toBeNull();
});

test("publicMediaUrl builds the route URL", () => {
  const url = publicMediaUrl("video", "v1");
  expect(url.startsWith("https://app.test/api/blog/public-media/")).toBe(true);
  expect(verifyMediaToken(url.split("/").pop()!)).toEqual({ kind: "video", id: "v1" });
});

test("publicMediaUrl throws on localhost", () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
  expect(() => publicMediaUrl("video", "v1")).toThrow(/public MagnetOS URL/);
});
