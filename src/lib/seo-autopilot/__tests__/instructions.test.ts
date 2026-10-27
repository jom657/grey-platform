import { gainLabelFor, howToApply } from "@/lib/seo-autopilot/instructions";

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

test("schema checks with the Schema Markup Validator (the Rich Results Test skips Service)", () => {
  expect(howToApply("SCHEMA", "yoast")[0]).toMatch(/Schema Markup Validator/);
  expect(howToApply("SCHEMA", null).join(" ")).not.toMatch(/Rich Results Test/);
});

test("rank math schema goes in Custom Schema, pasted without the script tag", () => {
  const s = howToApply("SCHEMA", "rankmath").join(" ");
  expect(s).toMatch(/Schema Generator → Custom Schema/);
  expect(s).toMatch(/Copy JSON/);
});

test("yoast schema goes in a Custom HTML block with the script tag", () => {
  const s = howToApply("SCHEMA", "yoast").join(" ");
  expect(s).toMatch(/Custom HTML block/);
  expect(s).toMatch(/Copy with script tag/);
});

describe("gainLabelFor", () => {
  test("schema shows the page's search impressions, never a rich-result claim", () => {
    expect(gainLabelFor("SCHEMA", "rich result eligible", { impressions90d: 12345 })).toBe("12,345 impressions (90 days)");
    expect(gainLabelFor("SCHEMA", "rich result eligible", {})).toBe("Structured data");
  });
  test("refresh and check-indexing say the 3-month window", () => {
    expect(gainLabelFor("REFRESH", "40 clicks lost", { clicksPrior: 100, clicksNow: 60 })).toBe("40 clicks lost (3 mo)");
    expect(gainLabelFor("CHECK_INDEXING", "9 clicks lost", { clicksPrior: 10, clicksNow: 1 })).toBe("9 clicks lost (3 mo)");
  });
  test("title/meta keeps its monthly estimate", () => {
    expect(gainLabelFor("TITLE_META", "+12 clicks/mo est.", {})).toBe("+12 clicks/mo est.");
  });
});

test("every type has steps", () => {
  for (const t of ["TITLE_META", "SCHEMA", "REFRESH", "CHECK_INDEXING"] as const) expect(howToApply(t, null).length).toBeGreaterThan(2);
});
