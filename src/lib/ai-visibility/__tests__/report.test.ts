/**
 * @jest-environment node
 */
const findMany = jest.fn();
const tenantDb = jest.fn((...args: [string]) => (void args, { aiVisibilityRun: { findMany } }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));
const featureOn = jest.fn(async (...args: [string]) => (void args, true));
jest.mock("@/lib/ai-visibility/feature", () => ({ agencyHasAiVisibility: (id: string) => featureOn(id) }));

import { keepShown, readReportAiVisibility, toReportAiVisibility } from "@/lib/ai-visibility/report";
import { publishedToReport } from "@/lib/reports/monthly/to-report";
import type { ClientReport } from "@/lib/reports/client-report";

const results = {
  v: 1,
  brand: { names: ["acme roofing"], domain: "acme.com" },
  questions: ["Q1", "Q2", "Q3", "Q4"].map((text, i) => ({
    text, service: "Roof repair", city: null,
    cells: [{ engine: "chatgpt", status: "ok", found: i !== 1, how: i !== 1 ? "name" : null, snippet: "Call Acme Roofing.", named: ["Rival"], sources: ["yelp.com"] }],
  })),
  engines: [{ engine: "chatgpt", answers: 4, found: 3 }],
};
const run = (startedAt: string, score: number) => ({ startedAt: new Date(startedAt), found: 3, answers: 4, score, results });

beforeEach(() => {
  jest.clearAllMocks();
  featureOn.mockResolvedValue(true);
});

it("toReportAiVisibility keeps counts, engines and up to 3 found-for questions, nothing else", () => {
  const r = toReportAiVisibility(run("2026-11-02T09:45:00Z", 0.75), 0.5)!;
  expect(r).toEqual({
    found: 3, answers: 4, prevScore: 0.5, shown: true, checkedOn: "2026-11-02",
    engines: [{ engine: "chatgpt", found: 3, answers: 4 }], foundFor: ["Q1", "Q3", "Q4"],
  });
  expect(JSON.stringify(r)).not.toMatch(/Rival|yelp|Call Acme|acme\.com/);
  expect(toReportAiVisibility({ ...run("2026-11-02T00:00:00Z", 1), results: null }, null)).toBeNull();
});

it("reads the newest check up to the period end through tenantDb; prevScore from an earlier month", async () => {
  findMany.mockResolvedValue([run("2026-11-20T00:00:00Z", 0.75), run("2026-11-02T00:00:00Z", 0.6), run("2026-10-02T00:00:00Z", 0.25)]);
  const until = new Date("2026-11-30T23:59:59Z");
  const r = await readReportAiVisibility("A", "c1", until);
  expect(tenantDb).toHaveBeenCalledWith("A");
  expect(findMany.mock.calls[0][0].where).toEqual({ clientAccountId: "c1", status: "DONE", startedAt: { lte: until } });
  expect(r).toMatchObject({ checkedOn: "2026-11-20", prevScore: 0.25 });
});

it("leaves out a check more than 45 days before the period end, and anything when the feature is off", async () => {
  findMany.mockResolvedValue([run("2026-10-01T00:00:00Z", 0.75)]);
  expect(await readReportAiVisibility("A", "c1", new Date("2026-11-30T23:59:59Z"))).toBeNull();
  featureOn.mockResolvedValue(false);
  expect(await readReportAiVisibility("B", "c1")).toBeNull();
  expect(findMany).toHaveBeenCalledTimes(1);
});

it("keepShown keeps a hidden block hidden", () => {
  const fresh = toReportAiVisibility(run("2026-11-02T00:00:00Z", 0.75), null)!;
  expect(keepShown(fresh, { ...fresh, shown: false })?.shown).toBe(false);
  expect(keepShown(fresh, null)?.shown).toBe(true);
  expect(keepShown(null, fresh)).toBeNull();
});

it("a published report shows its frozen block, unless the agency hid it", () => {
  const ai = toReportAiVisibility(run("2026-11-02T00:00:00Z", 0.75), null)!;
  const base = { month: "2026-11", headline: [] } as unknown as ClientReport;
  const content = { v: 1 as const, headline: [], verdict: "", summary: "", improved: [], work: [], comingUp: "", note: "", goals: null, aiVisibility: ai };
  const row = { content, publishedAt: "2026-12-05T00:00:00Z", periodStart: "2026-11-01", periodEnd: "2026-11-30" };
  expect(publishedToReport(base, row).aiVisibility).toEqual(ai);
  expect(publishedToReport(base, { ...row, content: { ...content, aiVisibility: { ...ai, shown: false } } }).aiVisibility).toBeNull();
});
