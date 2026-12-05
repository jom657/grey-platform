/**
 * @jest-environment node
 */
// Source tabs: full names with icons, unconnected sources greyed (not hidden).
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

it("an unconnected source is greyed, not hidden", () => {
  const links: PlatformLinks = { ...NO_LINKS, gsc: true, fb: false };
  const html = render({ links });
  expect(html).toContain("Facebook Ads (not connected)");
  expect(html).toContain('aria-disabled="true"');
});

it("tabState", () => {
  expect(tabState("gsc", { ...NO_LINKS, gsc: true })).toBe("on");
  expect(tabState("google", { ...NO_LINKS, googleAds: false })).toBe("off");
  expect(tabState("gsc", null)).toBe("on");
  expect(tabState("overview", NO_LINKS)).toBe("on");
});
