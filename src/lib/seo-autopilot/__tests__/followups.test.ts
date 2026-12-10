jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    seoFix: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
    blogAutomationConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  },
}));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: jest.fn() }));
jest.mock("@/lib/seo-autopilot/page-reader", () => ({ readPage: jest.fn() }));
jest.mock("@/lib/seo-autopilot/gsc", () => ({ fetchPageMetrics: jest.fn() }));
jest.mock("@/lib/blog/config", () => ({ getBlogWpCreds: jest.fn(() => null) }));

import prisma from "@/lib/prisma";
import { loadGscScope } from "@/lib/seo-autopilot/gsc-store";
import { readPage } from "@/lib/seo-autopilot/page-reader";
import { fetchPageMetrics } from "@/lib/seo-autopilot/gsc";
import { checkLive, verifyDoneFix, measureFix } from "@/lib/seo-autopilot/followups";

type M = jest.Mock;
const db = prisma as unknown as Record<string, Record<string, M>>;
const DAY = 86_400_000;
const head = (p: Record<string, unknown> = {}) => ({
  title: null,
  metaDescription: null,
  jsonLd: [],
  jsonLdErrors: [],
  noindex: false,
  canonical: null,
  plugin: null,
  hasQa: false,
  contentHash: "old",
  text: "",
  ...p,
});
const tm = {
  type: "TITLE_META",
  draft: { title: "Water Heater Repair in Tampa | Acme", metaDescription: "Meta one", altTitle: "Alt Title", altMetaDescription: "Meta two" },
  current: {},
};

describe("checkLive", () => {
  test("title/meta: primary or alternative counts, case and spacing ignored", () => {
    expect(checkLive(tm as never, head({ title: " water heater repair in tampa | acme ", metaDescription: "Meta one" }))).toBe(true);
    expect(checkLive(tm as never, head({ title: "Alt Title", metaDescription: "Meta two" }))).toBe(true);
    expect(checkLive(tm as never, head({ title: "Alt Title", metaDescription: "something else" }))).toBe(false);
    expect(checkLive(tm as never, head({ title: "Old", metaDescription: "Meta one" }))).toBe(false);
  });
  test("title/meta: HTML entities decoded", () => {
    const f = { ...tm, draft: { ...tm.draft, title: "Tom & Sons | Plumbing" } };
    expect(checkLive(f as never, head({ title: "Tom &amp; Sons | Plumbing", metaDescription: "Meta one" }))).toBe(true);
  });
  test("schema: the draft's @type is on the page", () => {
    const f = { type: "SCHEMA", draft: { jsonLd: { "@context": "https://schema.org", "@type": "Plumber" } }, current: {} };
    expect(checkLive(f as never, head({ jsonLd: [{ "@graph": [{ "@type": "Plumber" }] }] }))).toBe(true);
    expect(checkLive(f as never, head())).toBe(false);
  });
  test("refresh: page text changed", () => {
    const f = { type: "REFRESH", draft: {}, current: { contentHash: "old" } };
    expect(checkLive(f as never, head({ contentHash: "new" }))).toBe(true);
    expect(checkLive(f as never, head({ contentHash: "old" }))).toBe(false);
  });
});

describe("verifyDoneFix", () => {
  const done = { id: "f1", clientAccountId: "c1", status: "DONE", liveCheckTries: 0, pageUrlRaw: "https://acme.com/a", ...tm };
  beforeEach(() => jest.clearAllMocks());

  test("live → LIVE", async () => {
    db.seoFix.findUnique.mockResolvedValue(done);
    (readPage as M).mockResolvedValue({ status: "ok", httpStatus: 200, head: head({ title: "Alt Title", metaDescription: "Meta two" }) });
    await verifyDoneFix("f1");
    expect(db.seoFix.update.mock.calls[0][0].data).toMatchObject({ liveCheck: "LIVE", liveCheckTries: 1 });
  });
  test("blocked page leaves it pending", async () => {
    db.seoFix.findUnique.mockResolvedValue(done);
    (readPage as M).mockResolvedValue({ status: "blocked" });
    await verifyDoneFix("f1");
    expect(db.seoFix.update.mock.calls[0][0].data).toMatchObject({ liveCheck: "PENDING", liveCheckTries: 1 });
  });
  test("stops after 7 tries", async () => {
    db.seoFix.findUnique.mockResolvedValue({ ...done, liveCheckTries: 7 });
    await verifyDoneFix("f1");
    expect(readPage).not.toHaveBeenCalled();
  });
});

describe("measureFix", () => {
  const doneAt = new Date("2026-09-01T00:00:00Z");
  const fix = { id: "f1", clientAccountId: "c1", status: "DONE", doneAt, result: null, pageUrl: "https://acme.com/a", query: "q", type: "TITLE_META" };
  beforeEach(() => {
    jest.clearAllMocks();
    db.seoFix.findUnique.mockResolvedValue(fix);
    (loadGscScope as jest.Mock).mockResolvedValue({ agencyKey: 3, clientKey: 7, sourceIds: [11] });
    (fetchPageMetrics as M)
      .mockResolvedValueOnce({ clicks: 10, impressions: 1000, ctr: 0.01, position: 3.2 })
      .mockResolvedValueOnce({ clicks: 40, impressions: 1000, ctr: 0.04, position: 3.0 });
  });

  test("stores before/after from the store scope", async () => {
    await measureFix("f1", new Date(doneAt.getTime() + 34 * DAY));
    expect((fetchPageMetrics as M).mock.calls[0][0]).toEqual({ agencyKey: 3, clientKey: 7, sourceIds: [11] });
    expect(db.seoFix.update).toHaveBeenCalled();
  });

  test("no scope: returns without writing", async () => {
    (loadGscScope as jest.Mock).mockResolvedValue(null);
    await measureFix("f1", new Date(doneAt.getTime() + 40 * DAY));
    expect(fetchPageMetrics).not.toHaveBeenCalled();
    expect(db.seoFix.update).not.toHaveBeenCalled();
  });

  test("not measured before day 34", async () => {
    await measureFix("f1", new Date(doneAt.getTime() + 33 * DAY));
    expect(fetchPageMetrics).not.toHaveBeenCalled();
  });

  test("on day 34: before = [done−28, done), after = [done+3, done+31), query-level for title/meta", async () => {
    await measureFix("f1", new Date(doneAt.getTime() + 34 * DAY));
    const [b, a] = (fetchPageMetrics as M).mock.calls;
    expect(b.slice(1)).toEqual(["https://acme.com/a", new Date(doneAt.getTime() - 28 * DAY), doneAt, "q"]);
    expect(a.slice(1)).toEqual(["https://acme.com/a", new Date(doneAt.getTime() + 3 * DAY), new Date(doneAt.getTime() + 31 * DAY), "q"]);
    expect(db.seoFix.update.mock.calls[0][0].data.result).toMatchObject({ deltaClicks: 30, deltaCtr: 0.03, deltaPosition: -0.2 });
  });

  test("refresh fixes measure the whole page", async () => {
    db.seoFix.findUnique.mockResolvedValue({ ...fix, type: "REFRESH" });
    await measureFix("f1", new Date(doneAt.getTime() + 40 * DAY));
    expect((fetchPageMetrics as M).mock.calls[0][4]).toBeNull();
  });
});
