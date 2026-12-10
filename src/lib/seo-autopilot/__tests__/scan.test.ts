jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    seoFix: { count: jest.fn(), findMany: jest.fn(), createMany: jest.fn() },
    seoFixConfig: { findUnique: jest.fn(), upsert: jest.fn() },
    seoScan: { create: jest.fn(), update: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn() },
    automation: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/seo-autopilot/gsc", () => ({
  fetchCtrOutlierPages: jest.fn(),
  fetchDecayPages: jest.fn(),
  fetchTopPages: jest.fn(),
}));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: jest.fn() }));
jest.mock("@/lib/seo-autopilot/page-reader", () => ({ readPage: jest.fn() }));
jest.mock("@/lib/seo-autopilot/limits", () => ({ checkAutopilotRunAllowed: jest.fn() }));
jest.mock("@/lib/automations/scheduler", () => ({ runClientOnce: jest.fn() }));
jest.mock("@/lib/blog/config", () => ({ getBlogWpCreds: jest.fn(() => null) }));
jest.mock("@/lib/clients/service-list", () => ({ readServiceList: jest.fn() }));

import prisma from "@/lib/prisma";
import { fetchCtrOutlierPages, fetchDecayPages, fetchTopPages } from "@/lib/seo-autopilot/gsc";
import { DECAY_RAMP_UP_NOTE } from "@/lib/seo-autopilot/constants";
import { loadGscScope } from "@/lib/seo-autopilot/gsc-store";
import { readPage } from "@/lib/seo-autopilot/page-reader";
import { checkAutopilotRunAllowed } from "@/lib/seo-autopilot/limits";
import { runClientOnce } from "@/lib/automations/scheduler";
import { readServiceList } from "@/lib/clients/service-list";
import { runSeoScan, startSeoScan } from "@/lib/seo-autopilot/scan";

type M = jest.Mock;
const db = prisma as unknown as Record<string, Record<string, M>>;

const client = {
  businessName: "Acme Plumbing",
  website: "https://acme.com",
  serviceArea: "Tampa, FL",
  address: "1 Main St, Tampa, FL 33601",
  status: "ACTIVE",
  brain: null,
  aiContext: "ctx",
  blogConfig: null,
};
const head = (p: Record<string, unknown> = {}) => ({
  title: "Old title",
  metaDescription: null,
  jsonLd: [],
  jsonLdErrors: [],
  noindex: false,
  canonical: null,
  plugin: "yoast",
  hasQa: false,
  contentHash: "hash",
  text: "page text",
  ...p,
});
const ctrPage = {
  pageUrl: "https://acme.com/water-heater",
  pageUrlRaw: "https://acme.com/water-heater/",
  topQuery: "water heater repair tampa",
  queries: [{ query: "water heater repair tampa", impressions: 2100, clicks: 29, ctr: 0.014, position: 3.2, expectedCtr: 0.1, clickUpside: 181 }],
  clickUpside: 181,
};
const base = { clientAccountId: "c1", automationId: "a1", skillId: "s1", skillName: "seo_autopilot" };
const weekly = { ...base, trigger: "WEEKLY" as const };
const manual = { ...base, trigger: "MANUAL" as const, types: ["TITLE_META" as const] };

beforeEach(() => {
  jest.clearAllMocks();
  (loadGscScope as jest.Mock).mockResolvedValue({ agencyKey: 3, clientKey: 7, sourceIds: [11] });
  db.clientAccount.findUnique.mockResolvedValue(client);
  db.seoFix.count.mockResolvedValue(0);
  db.seoFix.findMany.mockResolvedValue([]);
  db.seoFixConfig.findUnique.mockResolvedValue(null);
  db.seoScan.create.mockResolvedValue({ id: "scan1" });
  db.seoScan.findUnique.mockResolvedValue({ status: "DONE" });
  (fetchCtrOutlierPages as M).mockResolvedValue([ctrPage]);
  (fetchDecayPages as M).mockResolvedValue({ pages: [], shortHistory: false });
  (fetchTopPages as M).mockResolvedValue([{ pageUrl: "https://acme.com/blog/tips", pageUrlRaw: "https://acme.com/blog/tips", impressions: 10 }]);
  (readPage as M).mockResolvedValue({ status: "ok", httpStatus: 200, head: head(), source: "page" });
  (checkAutopilotRunAllowed as M).mockResolvedValue({ ok: true, used: 0, cap: 40 });
  (runClientOnce as M).mockResolvedValue({ ok: true, summary: "1 fixes drafted" });
  (readServiceList as M).mockReturnValue(["Water Heater Repair"]);
});

test("weekly scan pauses a client with 10 open fixes (the scan row says so)", async () => {
  db.seoFix.count.mockResolvedValue(10);
  const r = await runSeoScan(weekly);
  expect(r.status).toBe("paused");
  expect(r.message).toBe("Paused: 10 open");
  expect(db.seoScan.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "DONE", message: "Paused: 10 open" }) }));
  expect(runClientOnce).not.toHaveBeenCalled();
});

test("manual scan ignores the open limit and drafts", async () => {
  db.seoFix.count.mockResolvedValueOnce(12).mockResolvedValue(1);
  const r = await runSeoScan(manual);
  expect(r.status).toBe("drafted");
  expect(runClientOnce).toHaveBeenCalledWith(expect.objectContaining({ baseInput: { scanId: "scan1" }, clientAccountId: "c1" }));
  const upd = db.seoScan.update.mock.calls.find(([a]) => a.data.ranAgent === true)[0];
  expect(upd.data.candidates[0]).toMatchObject({ key: "TITLE_META:https://acme.com/water-heater", expectedGain: 181 });
});

test("blocked pages create no fixes and are counted", async () => {
  (readPage as M).mockResolvedValue({ status: "blocked" });
  const r = await runSeoScan(manual);
  expect(r.status).toBe("nothing-new");
  expect(runClientOnce).not.toHaveBeenCalled();
  expect(db.seoFixConfig.upsert).toHaveBeenCalledWith(
    expect.objectContaining({ update: expect.objectContaining({ unreadablePages: 1 }) })
  );
});

test("no GSC source linked → no-gsc, the scan row says so, no run", async () => {
  (loadGscScope as jest.Mock).mockResolvedValue(null);
  const r = await runSeoScan(manual);
  expect(r.status).toBe("no-gsc");
  expect(db.seoScan.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ message: "Search Console isn't linked for this client yet." }) }));
  expect(runClientOnce).not.toHaveBeenCalled();
});

test("a linked client with zero GSC rows → no-gsc, not 'No new fixes'", async () => {
  (fetchCtrOutlierPages as M).mockResolvedValue([]);
  (fetchTopPages as M).mockResolvedValue([]);
  const r = await runSeoScan(manual);
  expect(r.status).toBe("no-gsc");
  expect(r.message).toMatch(/No Search Console data yet/);
});

test("detectors get the scope, and magnetClientId is never selected", async () => {
  (fetchCtrOutlierPages as M).mockResolvedValue([]);
  (fetchDecayPages as M).mockResolvedValue({ pages: [], shortHistory: false });
  (fetchTopPages as M).mockResolvedValue([]);
  await runSeoScan(manual);
  expect((fetchTopPages as M).mock.calls[0][0]).toEqual({ agencyKey: 3, clientKey: 7, sourceIds: [11] });
  const sel = (prisma.clientAccount.findUnique as M).mock.calls[0][0].select;
  expect(sel).not.toHaveProperty("magnetClientId");
});

test("WP-fallback reads never produce schema or refresh fixes", async () => {
  (fetchCtrOutlierPages as M).mockResolvedValue([]);
  (fetchTopPages as M).mockResolvedValue([{ pageUrl: "https://acme.com/water-heater-repair", pageUrlRaw: "https://acme.com/water-heater-repair", impressions: 900 }]);
  (fetchDecayPages as M).mockResolvedValue({
    pages: [
      { pageUrl: "https://acme.com/drains", pageUrlRaw: "https://acme.com/drains", clicksNow: 40, clicksPrior: 100, dropPct: 0.6, noYearAgoData: false, lostQueries: [] },
    ],
    shortHistory: false,
  });
  (readPage as M).mockResolvedValue({ status: "ok", httpStatus: 200, head: head(), source: "wp" });
  const r = await runSeoScan({ ...base, trigger: "MANUAL", types: ["SCHEMA", "REFRESH"] });
  expect(r.status).toBe("nothing-new");
  expect(db.seoFixConfig.upsert.mock.calls[0][0].update.unreadablePages).toBe(2);
});

test("a junk canonical doesn't fail the scan", async () => {
  (fetchCtrOutlierPages as M).mockResolvedValue([]);
  (fetchDecayPages as M).mockResolvedValue({
    pages: [
      { pageUrl: "https://acme.com/drains", pageUrlRaw: "https://acme.com/drains", clicksNow: 40, clicksPrior: 100, dropPct: 0.6, noYearAgoData: false, lostQueries: [] },
    ],
    shortHistory: false,
  });
  (readPage as M).mockResolvedValue({ status: "ok", httpStatus: 200, head: head({ canonical: "http://[bad" }), source: "page" });
  const r = await runSeoScan({ ...base, trigger: "MANUAL", types: ["REFRESH"] });
  expect(r.status).toBe("drafted");
});

test("a given scanId is used instead of creating a row", async () => {
  await runSeoScan({ ...manual, scanId: "pre" });
  expect(db.seoScan.create).not.toHaveBeenCalled();
  expect(runClientOnce).toHaveBeenCalledWith(expect.objectContaining({ baseInput: { scanId: "pre" } }));
});

test("empty services list → no-services, no run", async () => {
  (readServiceList as M).mockReturnValue([]);
  const r = await runSeoScan(manual);
  expect(r.status).toBe("no-services");
  expect(runClientOnce).not.toHaveBeenCalled();
});

test("daily cap reached → cap-reached, no run", async () => {
  (checkAutopilotRunAllowed as M).mockResolvedValue({ ok: false, reason: "Daily SEO Autopilot limit reached (40/40), resets at midnight PHT", used: 40, cap: 40 });
  const r = await runSeoScan(manual);
  expect(r.status).toBe("cap-reached");
  expect(runClientOnce).not.toHaveBeenCalled();
});

test("noindex decay page → CHECK_INDEXING fix stored directly, not drafted", async () => {
  (fetchCtrOutlierPages as M).mockResolvedValue([]);
  (fetchDecayPages as M).mockResolvedValue({
    pages: [
      { pageUrl: "https://acme.com/drains", pageUrlRaw: "https://acme.com/drains", clicksNow: 40, clicksPrior: 100, dropPct: 0.6, noYearAgoData: false, lostQueries: [] },
    ],
    shortHistory: false,
  });
  (readPage as M).mockResolvedValue({ status: "ok", httpStatus: 200, head: head({ noindex: true }), source: "page" });
  const r = await runSeoScan({ ...base, trigger: "MANUAL", types: ["REFRESH"] });
  expect(db.seoFix.createMany.mock.calls[0][0].data[0]).toMatchObject({ type: "CHECK_INDEXING", pageUrl: "https://acme.com/drains" });
  expect(runClientOnce).not.toHaveBeenCalled();
  expect(r.status).toBe("drafted");
});

test("a 404 decay page → CHECK_INDEXING; a network error → unreadable", async () => {
  (fetchCtrOutlierPages as M).mockResolvedValue([]);
  (fetchDecayPages as M).mockResolvedValue({
    pages: [
      { pageUrl: "https://acme.com/a", pageUrlRaw: "https://acme.com/a", clicksNow: 0, clicksPrior: 100, dropPct: 1, noYearAgoData: false, lostQueries: [] },
      { pageUrl: "https://acme.com/b", pageUrlRaw: "https://acme.com/b", clicksNow: 0, clicksPrior: 90, dropPct: 1, noYearAgoData: false, lostQueries: [] },
    ],
    shortHistory: false,
  });
  (readPage as M).mockResolvedValueOnce({ status: "error", httpStatus: 404 }).mockResolvedValueOnce({ status: "error", httpStatus: null });
  await runSeoScan({ ...base, trigger: "MANUAL", types: ["REFRESH"] });
  const rows = db.seoFix.createMany.mock.calls[0][0].data;
  expect(rows.map((x: { pageUrl: string }) => x.pageUrl)).toEqual(["https://acme.com/a"]);
  expect(db.seoFixConfig.upsert.mock.calls[0][0].update.unreadablePages).toBe(1);
});

test("run finished without submitting → scan FAILED", async () => {
  db.seoScan.findUnique.mockResolvedValue({ status: "RUNNING" });
  (runClientOnce as M).mockResolvedValue({ ok: false, summary: "sidecar timeout" });
  const r = await runSeoScan(manual);
  expect(r.status).toBe("failed");
  expect(db.seoScan.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", message: "sidecar timeout" }) })
  );
});

test("startSeoScan creates the RUNNING row before returning (a double click sees it)", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "a1", skillId: "s1", skill: { name: "seo_autopilot" } });
  db.seoScan.findFirst.mockResolvedValue(null);
  db.seoScan.create.mockResolvedValue({ id: "pre" });
  const r = await startSeoScan({ clientAccountId: "c1", trigger: "MANUAL", types: ["SCHEMA"] });
  expect(r.ok).toBe(true);
  expect(db.seoScan.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ clientAccountId: "c1", status: "RUNNING", types: ["SCHEMA"] }) }));
});

test("startSeoScan refuses while a scan is running for the client", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "a1", skillId: "s1", skill: { name: "seo_autopilot" } });
  db.seoScan.findFirst.mockResolvedValue({ id: "running" });
  expect(await startSeoScan({ clientAccountId: "c1", trigger: "MANUAL" })).toEqual({
    ok: false,
    message: "A scan is already running for this client.",
  });
});

describe("decay ramp-up (too little Search Console history)", () => {
  test("decay skipped: a DONE result says refresh checks start later", async () => {
    (readPage as M).mockResolvedValue({ status: "blocked" });
    (fetchDecayPages as M).mockResolvedValue({ pages: [], shortHistory: true });
    const r = await runSeoScan({ ...base, trigger: "MANUAL", types: ["TITLE_META", "REFRESH"] });
    expect(r.status).toBe("nothing-new");
    expect(r.message).toBe(`No new fixes ${DECAY_RAMP_UP_NOTE}`);
    expect(db.seoScan.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ message: `No new fixes ${DECAY_RAMP_UP_NOTE}` }) }));
  });
  test("decay skipped after a drafted run: the submitted message gets the note", async () => {
    (fetchDecayPages as M).mockResolvedValue({ pages: [], shortHistory: true });
    db.seoScan.findUnique.mockResolvedValue({ status: "DONE", message: "1 fixes" });
    db.seoFix.count.mockResolvedValueOnce(0).mockResolvedValue(1);
    const r = await runSeoScan({ ...base, trigger: "MANUAL", types: ["TITLE_META", "REFRESH"] });
    expect(r.status).toBe("drafted");
    expect(r.message).toBe(`1 fixes ${DECAY_RAMP_UP_NOTE}`);
    expect(db.seoScan.update).toHaveBeenLastCalledWith({ where: { id: "scan1" }, data: { message: `1 fixes ${DECAY_RAMP_UP_NOTE}` } });
  });
  test("enough history: no note", async () => {
    (readPage as M).mockResolvedValue({ status: "blocked" });
    const r = await runSeoScan({ ...base, trigger: "MANUAL", types: ["TITLE_META", "REFRESH"] });
    expect(r.message).toBe("No new fixes");
  });
});
