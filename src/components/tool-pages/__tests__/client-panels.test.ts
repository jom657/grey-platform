/**
 * @jest-environment node
 */
// The opened rows of Business Profile, Content and SEO Fixes say what is true for the client: what is
// missing, what happens next, and no change buttons for a read-only viewer.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/link", () => ({
  __esModule: true,
  default: (p: { href: string; children: unknown }) => jest.requireActual("react").createElement("a", { href: p.href }, p.children),
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import type { ToolClientRow } from "@/lib/tool-pages/types";
import type { GbpClientInsight } from "@/lib/tool-pages/gbp-insights";
import type { ContentClientInsight } from "@/lib/tool-pages/content-insights";
import type { SeoClientInsight } from "@/lib/tool-pages/seo-insights";
import { GbpClientPanel } from "../gbp/GbpClientPanel";
import { ContentClientPanel } from "../content/ContentClientPanel";
import { SeoClientPanel } from "../seo-fixes/SeoClientPanel";
import { MapCoverage } from "../map-grids/MapCoverage";

const row = (over: Partial<ToolClientRow> = {}): ToolClientRow =>
  ({ clientAccountId: "c1", businessName: "Alpha", status: "on", problem: null, fixHref: null, last: null, next: null, mode: "", ...over });
const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Business Profile", () => {
  const insight = (over: Partial<GbpClientInsight> = {}): GbpClientInsight => ({
    newReviews: 0, waiting: 0, monitored: true,
    rule: { replyMode: "AUTO_POST", autoPostMinStars: 4, negativeThreshold: 3 },
    posts: { on: false, cadence: "every week", approve: true }, recent: [], ...over,
  });
  const render = (r: ToolClientRow, i: GbpClientInsight, canWrite = true) =>
    renderToStaticMarkup(createElement(GbpClientPanel, { row: r, insight: i, canWrite, onSettings: noop }));

  it("shows which ratings are posted by themselves", () => {
    const html = render(row(), insight());
    expect(html).toContain('aria-label="4 stars: posted by itself"');
    expect(html).toContain('aria-label="3 stars: you approve"');
    expect(text(html)).toContain("It goes on Google by itself");
  });

  it("says so when replies are by hand and reviews are only read on Run now", () => {
    const t = text(render(row({ status: "off" }), insight({ monitored: false, rule: { replyMode: "MANUAL", autoPostMinStars: 4, negativeThreshold: 3 } })));
    expect(t).toContain("once this is on");
    expect(t).toContain("read when you press Run now");
    expect(t).toContain("No reply is written");
    expect(t).not.toContain("You approve");
  });

  it("links the missing step, only for someone who can change it", () => {
    const setup = row({ status: "setup", fixHref: "/portal/clients/c1?tab=setup" });
    expect(render(setup, insight())).toContain('href="/portal/clients/c1?tab=setup"');
    expect(render(setup, insight(), false)).not.toContain('href="/portal/clients/c1?tab=setup"');
    // Once a profile is picked, the login is what's left.
    expect(text(render(row({ status: "setup", fixHref: "/portal/settings?tab=accounts" }), insight()))).toContain("Connect a Google login");
  });
});

describe("Content", () => {
  const insight = (over: Partial<ContentClientInsight> = {}): ContentClientInsight => ({
    missing: [], published: 0, waiting: 0, topics: [], queued: 0, ideasId: null, approveTopics: false, approvePosts: true, recent: [], ...over,
  });
  const render = (i: ContentClientInsight, r = row(), canWrite = true) =>
    text(renderToStaticMarkup(createElement(ContentClientPanel, { row: r, insight: i, canWrite, onSettings: noop, onPost: noop, onIdeas: noop })));

  it("lists the queue in order and how many more there are", () => {
    const t = render(insight({ topics: [{ id: "1", topic: "First", keyword: "drain" }, { id: "2", topic: "Second", keyword: null }], queued: 7 }));
    expect(t.indexOf("First")).toBeLessThan(t.indexOf("Second"));
    expect(t).toContain("and 5 more");
  });

  it("with no queue, says who picks the topic", () => {
    expect(render(insight())).toContain("The writer finds a topic");
    expect(render(insight({ approveTopics: true }))).toContain("wait for you to choose");
    expect(render(insight({ ideasId: "k1" }))).toContain("Choose ideas");
    expect(render(insight({ ideasId: "k1" }), row(), false)).toContain("See ideas");
  });

  it("names what is missing and what goes out without approval", () => {
    const t = render(insight({ missing: ["WEBSITE"], approvePosts: false }), row({ status: "setup", fixHref: "/x" }));
    expect(t).toContain("One step left before posts can be written");
    expect(t).toContain("published without waiting for approval");
  });
});

describe("SEO Fixes", () => {
  const none: SeoClientInsight = { open: 0, top: [], done: [], doneCount: 0, clicks: null };
  const render = (over: Partial<ToolClientRow> & { enabled?: boolean }) =>
    text(renderToStaticMarkup(createElement(SeoClientPanel, { row: { ...row(over), enabled: over.enabled ?? true, cap: 5 }, insight: none, canWrite: true, onFix: noop })));

  it("says when the scan is off, waiting for Search Console, or on", () => {
    expect(render({ status: "off", enabled: false })).toContain("weekly scan is off");
    expect(render({ status: "setup", fixHref: "/x" })).toContain("once Search Console is connected");
    expect(render({})).toContain("up to 5 fixes");
  });
});

it("the map summary is left out until there is a scan", () => {
  const render = (top3: number) => renderToStaticMarkup(createElement(MapCoverage, { bands: { top3, top10: 0, top20: 0, none: top3 } }));
  expect(render(0)).toBe("");
  expect(render(10)).toContain("top 3 at 50% of map points");
});
