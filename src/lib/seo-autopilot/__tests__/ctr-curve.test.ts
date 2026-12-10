import { expectedCtrForPosition, CTR_OUTLIER_RATIO } from "@/lib/seo-autopilot/ctr-curve";

test("curve values match the GSC tab's benchmark", () => {
  expect(expectedCtrForPosition(1)).toBe(0.3);
  expect(expectedCtrForPosition(3.2)).toBe(0.1);
  expect(expectedCtrForPosition(10)).toBe(0.015);
});

test("clamps outside 1–10", () => {
  expect(expectedCtrForPosition(0)).toBe(0.3);
  expect(expectedCtrForPosition(25)).toBe(0.015);
});

test("outlier ratio is unchanged", () => {
  expect(CTR_OUTLIER_RATIO).toBe(0.5);
});
