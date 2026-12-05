/**
 * @jest-environment node
 */
// Which source the page opens, and whether the tabs show.
import { resolveSource, showTabs } from "@/components/analytics/overview-routing";

it("no client → overview", () => {
  expect(resolveSource("gsc", { clientId: null, agency: false })).toBe("overview");
});

it("an agency opens every source, team panels included (Jom, 2026-12-05)", () => {
  for (const id of ["bing", "ghl", "local", "siteHealth", "llmVisibility", "rankTracker", "backlinks"] as const) {
    expect(resolveSource(id, { clientId: "c1", agency: true })).toBe(id);
  }
});

it("an agency opens its own sources", () => {
  expect(resolveSource("gsc", { clientId: "c1", agency: true })).toBe("gsc");
});

it("tabs only with a client", () => {
  expect(showTabs(null)).toBe(false);
  expect(showTabs("c1")).toBe(true);
});
