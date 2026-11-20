import { applyBrandHint } from "@/lib/clients/brand-hint";

const prev = { logo: "https://a/l.png", brandColors: "#0A2342", brandDetectedAt: "2026-11-20T00:00:00.000Z", website: "a.com" };

test("editing an unrelated field keeps the hint", () => {
  expect(applyBrandHint(prev, { ...prev, website: "b.com" }).brandDetectedAt).toBe(prev.brandDetectedAt);
});

test("hint survives a save that omits it", () => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { brandDetectedAt, ...rest } = prev;
  expect(applyBrandHint(prev, rest).brandDetectedAt).toBe(prev.brandDetectedAt);
});

test("changing logo or colours clears it", () => {
  expect(applyBrandHint(prev, { ...prev, logo: "https://a/new.png" }).brandDetectedAt).toBeUndefined();
  expect(applyBrandHint(prev, { ...prev, brandColors: "#0A2342, #C9A227" }).brandDetectedAt).toBeUndefined();
});

test("whitespace-only differences don't count as a change", () => {
  expect(applyBrandHint(prev, { ...prev, logo: " https://a/l.png " }).brandDetectedAt).toBe(prev.brandDetectedAt);
});

test("no hint before → none after", () => {
  expect(applyBrandHint({ website: "a.com" }, { website: "b.com" }).brandDetectedAt).toBeUndefined();
});
