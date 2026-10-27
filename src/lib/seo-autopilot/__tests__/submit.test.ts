jest.mock("@/lib/prisma", () => {
  const db = {
    clientAccount: { findUnique: jest.fn() },
    seoScan: { findUnique: jest.fn(), update: jest.fn() },
    seoFix: { findMany: jest.fn(), createMany: jest.fn() },
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(db));
  return { __esModule: true, default: db };
});
jest.mock("@/lib/clients/brain-context", () => ({ buildClientContext: jest.fn() }));
jest.mock("@/lib/clients/service-list", () => ({ readServiceList: jest.fn(() => ["Water Heater Repair"]) }));

import prisma from "@/lib/prisma";
import { buildClientContext } from "@/lib/clients/brain-context";
import { submitSeoFixes, buildSeoRunContext, SeoSubmitError, findHours } from "@/lib/seo-autopilot/submit";

type M = jest.Mock;
const db = prisma as unknown as Record<string, Record<string, M>>;

const candidate = (type: string, pageUrl: string) => ({
  key: `${type}:${pageUrl}`,
  type,
  pageUrl,
  pageUrlRaw: pageUrl,
  query: "water heater repair tampa",
  expectedGain: 100,
  gainLabel: "+100 clicks/mo est.",
  evidence: { windowDays: 28 },
  current: { title: "Old" },
  plugin: "yoast",
  pageKind: "service",
});
const scan = (p: Record<string, unknown> = {}) => ({
  id: "scan1",
  clientAccountId: "c1",
  kind: "SCAN",
  status: "RUNNING",
  submitAttempts: 0,
  candidates: [candidate("TITLE_META", "https://acme.com/a"), candidate("SCHEMA", "https://acme.com/")],
  ...p,
});
const meta = (n: number) => ("Water heater repair in Tampa. " + "x".repeat(200)).slice(0, n);
const goodTM = (key = "TITLE_META:https://acme.com/a") => ({
  key,
  titleMeta: {
    title: "Water Heater Repair in Tampa | Acme",
    metaDescription: meta(150),
    altTitle: "Tampa Water Heater Repair | Acme",
    altMetaDescription: meta(140),
    why: "Leads with the term.",
  },
});
const badTM = () => ({ ...goodTM(), titleMeta: { ...goodTM().titleMeta, title: "x".repeat(70) } });

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Acme Plumbing",
    phone: "8135550199",
    address: "1 Main St, Tampa, FL",
    website: "https://acme.com",
    serviceArea: "Tampa, FL",
    brain: null,
    aiContext: "Hours: Mon-Fri 8am-5pm",
  });
  db.seoScan.findUnique.mockResolvedValue(scan());
  db.seoFix.findMany.mockResolvedValue([]);
  (buildClientContext as M).mockResolvedValue("Acme is a plumber in Tampa.");
});

test("valid items become OPEN fixes and the scan is DONE", async () => {
  const r = await submitSeoFixes("c1", "scan1", [goodTM()]);
  expect(r).toEqual({ added: 1, dropped: [] });
  const row = db.seoFix.createMany.mock.calls[0][0].data[0];
  expect(row).toMatchObject({ type: "TITLE_META", pageUrl: "https://acme.com/a", scanId: "scan1", plugin: "yoast", expectedGain: 100 });
  expect(row.evidence.thinContext).toBeUndefined();
  expect(db.seoScan.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "DONE", message: "1 fixes" }) })
  );
});

test("inserts skip duplicates (an OPEN fix for the same page + type can't be created twice)", async () => {
  await submitSeoFixes("c1", "scan1", [goodTM()]);
  expect(db.seoFix.createMany.mock.calls[0][0].skipDuplicates).toBe(true);
});

test("refresh fixes keep the page text for later regenerates", async () => {
  db.seoScan.findUnique.mockResolvedValue(
    scan({ candidates: [{ ...candidate("REFRESH", "https://acme.com/r"), pageText: "Old page words" }] })
  );
  const refresh = {
    key: "REFRESH:https://acme.com/r",
    refresh: { diagnosis: "Lost terms.", changes: ["Add costs"], sections: [{ heading: "Costs", html: "<p>Most jobs run $150 to $350.</p>" }], dateAdvice: "update-modified" as const, rewriteInstead: false, changesMade: [] },
  };
  await submitSeoFixes("c1", "scan1", [refresh]);
  expect(db.seoFix.createMany.mock.calls[0][0].data[0].current.pageText).toBe("Old page words");
});

test("an unknown candidate key is dropped, not created", async () => {
  const r = await submitSeoFixes("c1", "scan1", [goodTM(), goodTM("TITLE_META:https://evil.com/")]);
  expect(r.dropped).toEqual(["TITLE_META:https://evil.com/"]);
  expect(db.seoFix.createMany.mock.calls[0][0].data).toHaveLength(1);
});

test("submitting after the scan is done throws", async () => {
  db.seoScan.findUnique.mockResolvedValue(scan({ status: "DONE" }));
  await expect(submitSeoFixes("c1", "scan1", [goodTM()])).rejects.toThrow(/already submitted/);
});

test("another client's scan is refused", async () => {
  db.seoScan.findUnique.mockResolvedValue(scan({ clientAccountId: "other" }));
  await expect(submitSeoFixes("c1", "scan1", [goodTM()])).rejects.toThrow(/Scan not found/);
});

test("1st attempt with an invalid draft → SeoSubmitError, nothing created", async () => {
  await expect(submitSeoFixes("c1", "scan1", [badTM()])).rejects.toBeInstanceOf(SeoSubmitError);
  expect(db.seoFix.createMany).not.toHaveBeenCalled();
  expect(db.seoScan.update).toHaveBeenCalledWith(expect.objectContaining({ data: { submitAttempts: 1 } }));
});

test("2nd attempt stores the valid items and drops the invalid ones", async () => {
  db.seoScan.findUnique.mockResolvedValue(scan({ submitAttempts: 1 }));
  const schema = {
    key: "SCHEMA:https://acme.com/",
    schema: { jsonLd: { "@context": "https://schema.org", "@type": "Plumber", name: "Acme Plumbing", aggregateRating: {} }, notes: "", missingFacts: [] },
  };
  const r = await submitSeoFixes("c1", "scan1", [goodTM(), schema]);
  expect(r).toEqual({ added: 1, dropped: ["SCHEMA:https://acme.com/"] });
});

test("a draft kind that doesn't match the candidate type is invalid", async () => {
  const wrong = { key: "TITLE_META:https://acme.com/a", schema: { jsonLd: {}, notes: "", missingFacts: [] } };
  await expect(submitSeoFixes("c1", "scan1", [wrong])).rejects.toThrow(/expects a titleMeta draft/);
});

test("empty Brain context → evidence.thinContext true", async () => {
  (buildClientContext as M).mockResolvedValue("  ");
  await submitSeoFixes("c1", "scan1", [goodTM()]);
  expect(db.seoFix.createMany.mock.calls[0][0].data[0].evidence.thinContext).toBe(true);
});

test("run context lists candidates, facts with hours, and recent skips", async () => {
  db.seoFix.findMany.mockResolvedValue([{ type: "TITLE_META", skipReason: "WRONG_SERVICE", skipNote: null, pageUrl: "https://acme.com/z" }]);
  const ctx = await buildSeoRunContext("c1", "scan1");
  expect(ctx.candidates.map((c) => c.key)).toEqual(["TITLE_META:https://acme.com/a", "SCHEMA:https://acme.com/"]);
  expect(ctx.facts).toMatchObject({ businessName: "Acme Plumbing", phone: "8135550199", hours: "Hours: Mon-Fri 8am-5pm" });
  expect(ctx.recentSkips).toEqual([{ type: "TITLE_META", reason: "WRONG_SERVICE", note: null, pageUrl: "https://acme.com/z" }]);
  expect(ctx.services).toEqual(["Water Heater Repair"]);
});

test("findHours needs real opening hours, not 'open since 2010'", () => {
  expect(findHours("We've been open since 2010.")).toBeNull();
  expect(findHours("Hours: Mon-Fri 8am-5pm")).toBe("Hours: Mon-Fri 8am-5pm");
  expect(findHours("Open 24/7 for emergencies")).toBe("Open 24/7 for emergencies");
  expect(findHours("- **Business hours**: 7:30 - 18:00 weekdays")).toBe("**Business hours**: 7:30 - 18:00 weekdays");
});

test("run context refuses a finished scan", async () => {
  db.seoScan.findUnique.mockResolvedValue(scan({ status: "FAILED" }));
  await expect(buildSeoRunContext("c1", "scan1")).rejects.toThrow("Scan not found or finished");
});
