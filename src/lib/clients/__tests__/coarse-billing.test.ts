import { coarseBillingStatus, isPayingCoarse } from "../coarse-billing";

test("live status wins over manual rollup", () => {
  expect(coarseBillingStatus("PAST_DUE", "ACTIVE")).toBe("PAST_DUE");
});

test("falls back to manual rollup when no live status", () => {
  expect(coarseBillingStatus(null, "ACTIVE")).toBe("ACTIVE");
});

test("null when neither present", () => {
  expect(coarseBillingStatus(null, null)).toBeNull();
});

test("isPayingCoarse true for live PAYING and manual ACTIVE/PAID", () => {
  expect(isPayingCoarse("PAYING")).toBe(true);
  expect(isPayingCoarse("ACTIVE")).toBe(true);
  expect(isPayingCoarse("PAID")).toBe(true);
});

test("isPayingCoarse false for past-due/pending/null", () => {
  expect(isPayingCoarse("PAST_DUE")).toBe(false);
  expect(isPayingCoarse("PENDING")).toBe(false);
  expect(isPayingCoarse(null)).toBe(false);
});
