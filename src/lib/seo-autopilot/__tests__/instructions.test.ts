import { howToApply } from "@/lib/seo-autopilot/instructions";

test("yoast title/meta steps", () => {
  expect(howToApply("TITLE_META", "yoast")).toEqual([
    "Open the page in WordPress (Pages → Edit).",
    "Scroll to the Yoast SEO box below the editor.",
    "Paste the new SEO title and meta description.",
    "Click Update.",
  ]);
});

test("rank math title/meta steps", () => {
  expect(howToApply("TITLE_META", "rankmath")[1]).toBe("Open the Rank Math panel (top right) → Edit Snippet.");
});

test("no plugin falls back to generic steps", () => {
  expect(howToApply("TITLE_META", null)[1]).toBe("Find the page's SEO / meta settings.");
});

test("schema starts with the Rich Results Test", () => {
  expect(howToApply("SCHEMA", "yoast")[0]).toMatch(/Rich Results Test/);
});

test("every type has steps", () => {
  for (const t of ["TITLE_META", "SCHEMA", "REFRESH", "CHECK_INDEXING"] as const) expect(howToApply(t, null).length).toBeGreaterThan(2);
});
