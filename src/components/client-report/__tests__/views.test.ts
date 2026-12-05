import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportTabs } from "../ReportTabs";
import { pickSource, pickView, pickWindow, reportLink } from "../views";

describe("pickView", () => {
  it("accepts the known views and defaults everything else to overview", () => {
    expect(pickView("analytics")).toBe("analytics");
    expect(pickView("work")).toBe("work");
    expect(pickView("all")).toBe("all");
    expect(pickView("<script>")).toBe("overview");
    expect(pickView(["work"])).toBe("overview");
    expect(pickView(undefined)).toBe("overview");
  });
});

describe("reportLink", () => {
  it("keeps month and view, and omits the defaults", () => {
    expect(reportLink({ month: "2026-11", view: "analytics" })).toBe("?month=2026-11&view=analytics");
    expect(reportLink({ month: "now", view: "overview" })).toBe("?");
    expect(reportLink({ view: "work" })).toBe("?view=work");
  });
  it("keeps the client param for /my-report", () => {
    expect(reportLink({ month: "2026-11", view: "work" }, { client: "c 1" })).toBe("?client=c+1&month=2026-11&view=work");
    expect(reportLink({ month: "now" }, { client: "abc" })).toBe("?client=abc");
  });
});

describe("ReportTabs", () => {
  const html = renderToStaticMarkup(createElement(ReportTabs, { view: "analytics", month: "2026-11", linkFor: (p) => reportLink(p) }));
  it("links all three views (desktop row and phone bar), keeping the month", () => {
    expect(html.match(/href="\?month=2026-11"/g)).toHaveLength(2);
    expect(html.match(/href="\?month=2026-11&amp;view=analytics"/g)).toHaveLength(2);
    expect(html.match(/href="\?month=2026-11&amp;view=work"/g)).toHaveLength(2);
  });
  it("marks only the active tab with aria-current", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-current="page"[^>]*>(<svg[^>]*>.*?<\/svg>)?(Analytics)/);
  });
  it("active tabs use the text colour (an agency's dark accent stays only on the line) and 44px targets", () => {
    for (const m of html.matchAll(/<a [^>]*aria-current="page"[^>]*class="([^"]*)"/g)) {
      expect(m[1]).toContain("text-foreground");
      expect(m[1]).not.toContain("text-[color:var(--report-accent)]");
    }
    for (const m of html.matchAll(/<a [^>]*class="([^"]*)"/g)) expect(m[1]).toContain("min-h-[44px]");
  });
});

describe("pickSource", () => {
  it("falls back to overview for junk and unavailable sources", () => {
    const available = ["overview", "gsc", "ga"] as const;
    expect(pickSource("gsc", [...available])).toBe("gsc");
    expect(pickSource("fb", [...available])).toBe("overview");
    expect(pickSource("siteHealth", [...available])).toBe("overview");
    expect(pickSource("<script>", [...available])).toBe("overview");
    expect(pickSource(["gsc"], [...available])).toBe("overview");
    expect(pickSource(undefined, [...available])).toBe("overview");
  });
});

describe("pickWindow", () => {
  it("falls back to 30d", () => {
    expect(pickWindow("7d")).toBe("7d");
    expect(pickWindow("mtd")).toBe("mtd");
    expect(pickWindow("30d")).toBe("30d");
    expect(pickWindow("custom")).toBe("30d");
    expect(pickWindow("1y")).toBe("30d");
    expect(pickWindow(["7d"])).toBe("30d");
    expect(pickWindow(undefined)).toBe("30d");
  });
});

describe("reportLink with source and window", () => {
  it("keeps source and window and omits their defaults", () => {
    expect(reportLink({ view: "analytics", source: "gsc", window: "7d" })).toBe("?view=analytics&source=gsc&window=7d");
    expect(reportLink({ view: "analytics", source: "overview", window: "30d" })).toBe("?view=analytics");
  });
});
