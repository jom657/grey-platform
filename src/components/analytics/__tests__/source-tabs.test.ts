/**
 * @jest-environment node
 */
// Source tabs: full names with icons; unconnected sources and Map Tracker without a scan are hidden.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SourceTabsBar, tabState } from "@/components/analytics/SourceTabsBar";
import { AGENCY_HIDDEN_SOURCES } from "@/components/analytics/agency-sources";
import { NO_LINKS, type PlatformLinks } from "@/lib/analytics/types";

const render = (props: Partial<React.ComponentProps<typeof SourceTabsBar>>) =>
  renderToStaticMarkup(React.createElement(SourceTabsBar, { active: "overview", onChange: () => {}, ...props }));

it("tabs use full names, never abbreviations", () => {
  const html = render({ hiddenIds: new Set(AGENCY_HIDDEN_SOURCES) });
  expect(html).toContain("Search Console");
  expect(html).toContain("Local Services Ads");
  expect(html).not.toMatch(/>(GSC|GADS|GHL|Bing)</);
  expect(html).not.toMatch(/Jump to/i);
});

it("an unconnected source is hidden; a connected one stays", () => {
  const links: PlatformLinks = { ...NO_LINKS, gsc: true, fb: false };
  const html = render({ links });
  expect(html).toContain("Search Console");
  expect(html).not.toContain("Facebook Ads");
  expect(html).not.toContain("not connected");
  expect(html).not.toContain("aria-disabled");
});

it("the active tab always renders, even when unconnected or hidden", () => {
  expect(render({ active: "fb", links: { ...NO_LINKS, fb: false } })).toContain("Facebook Ads");
  expect(render({ active: "mapTracker", hiddenIds: new Set(["mapTracker" as const]) })).toContain("Map Tracker");
});

it("Map Tracker shows unless hidden (no scan)", () => {
  expect(render({})).toContain("Map Tracker");
  expect(render({ hiddenIds: new Set(["mapTracker" as const]) })).not.toContain("Map Tracker");
});

it("tabState", () => {
  expect(tabState("gsc", { ...NO_LINKS, gsc: true })).toBe("on");
  expect(tabState("google", { ...NO_LINKS, googleAds: false })).toBe("off");
  expect(tabState("gsc", null)).toBe("on");
  expect(tabState("overview", NO_LINKS)).toBe("on");
  // AI search traffic is read from Google Analytics.
  expect(tabState("llm", { ...NO_LINKS, ga: false })).toBe("off");
  expect(tabState("llm", { ...NO_LINKS, ga: true })).toBe("on");
});
