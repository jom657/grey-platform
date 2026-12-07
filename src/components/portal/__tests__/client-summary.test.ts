import { analyticsHref, SUMMARY_SOURCES } from "../PortalClientSummary";
import type { PlatformLinks } from "@/lib/analytics/types";

describe("PortalClientSummary", () => {
  it("links to the agency's Analytics page for this client, keeping the window", () => {
    expect(analyticsHref("c1", "30d")).toBe("/portal/analytics?clientId=c1");
    expect(analyticsHref("c1", "mtd")).toBe("/portal/analytics?clientId=c1&window=mtd");
    expect(analyticsHref("c 1&x", "7d")).toBe("/portal/analytics?clientId=c+1%26x&window=7d");
  });

  it("lists every source with its state; HighLevel and CallRail are not available yet", () => {
    const links = { gsc: true, ga: false, googleAds: false, lsa: false, gbp: true, fb: false } as unknown as PlatformLinks;
    const states = Object.fromEntries(SUMMARY_SOURCES.map((s) => [s.label, s.state(links)]));
    expect(states).toEqual({
      "Search Console": "connected",
      "Google Analytics 4": "not_connected",
      "Google Ads": "not_connected",
      "Local Services Ads": "not_connected",
      "Business Profile": "connected",
      "Facebook Ads": "not_connected",
      HighLevel: "not_available",
      CallRail: "not_available",
    });
  });
});
