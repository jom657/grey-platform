/**
 * @jest-environment node
 */
// The Report tab's data: the last 6 complete months with their state, the chosen month's row and its preview.
import type { MonthlyReportRow } from "@/lib/reports/monthly/store";
import type { ReportContentV1 } from "@/lib/reports/monthly/content";

const listMonthlyReports = jest.fn();
const readyDraftClientIds = jest.fn();
jest.mock("@/lib/reports/monthly/store", () => ({
  listMonthlyReports: (...a: unknown[]) => listMonthlyReports(...a),
  readyDraftClientIds: (...a: unknown[]) => readyDraftClientIds(...a),
}));
const loadReportContext = jest.fn();
jest.mock("@/lib/reports/report-core", () => ({
  loadReportContext: (...a: unknown[]) => loadReportContext(...a),
  baseReport: (ctx: { client: unknown; agency: unknown }, month: string) => ({
    client: ctx.client,
    agency: ctx.agency,
    month,
    months: [],
    hero: { beforeAfter: null, calls: null, third: null },
    kpis: [],
    topSearches: [],
    notes: [],
    empty: false,
    analytics: { search: null, channels: null, profile: null, history: null },
    headline: [],
    verdict: "",
    analyticsVerdict: "",
    goals: null,
    workDone: { items: [], more: 0 },
    live: null,
    plan: null,
    liveFallback: null,
    published: null,
    publishedMonths: [],
  }),
}));

import { loadReportTab, reportReadyFor } from "@/lib/reports/monthly/tab-data";

const NOW = new Date("2026-12-06T10:00:00Z");
const content: ReportContentV1 = {
  v: 1,
  headline: [{ key: "calls", label: "Calls", value: 3, prev: 1, shown: true }],
  verdict: "More calls.",
  summary: "",
  improved: [],
  work: [],
  comingUp: "",
  note: "",
  goals: null,
};
const row = (month: string, over: Partial<MonthlyReportRow> = {}): MonthlyReportRow => ({
  id: `r-${month}`,
  clientAccountId: "c1",
  month,
  periodStart: `${month}-01`,
  periodEnd: `${month}-28`,
  status: "DRAFT",
  content,
  aiDraftedAt: null,
  aiError: null,
  publishedAt: null,
  publishedById: null,
  sentAt: null,
  sentTo: [],
  sendError: null,
  updatedById: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  loadReportContext.mockResolvedValue({ client: { name: "Smith Plumbing" }, agency: { brandName: "Bright", logoUrl: null, accent: "#0f6e6a" } });
});

describe("loadReportTab", () => {
  it("defaults to last month and labels states", async () => {
    listMonthlyReports.mockResolvedValue([
      row("2026-11"),
      row("2026-10", { status: "PUBLISHED", publishedAt: "2026-11-05T12:00:00.000Z" }),
      row("2026-09", { status: "PUBLISHED", publishedAt: "2026-10-04T12:00:00.000Z", sentAt: "2026-10-05T12:00:00.000Z" }),
    ]);
    const t = await loadReportTab("agA", "c1", undefined, NOW);
    expect(listMonthlyReports).toHaveBeenCalledWith("agA", "c1", ["2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06"]);
    expect(t.month).toBe("2026-11");
    expect(t.months).toEqual([
      { month: "2026-11", state: "draft", at: null },
      { month: "2026-10", state: "published", at: "2026-11-05T12:00:00.000Z" },
      { month: "2026-09", state: "sent", at: "2026-10-05T12:00:00.000Z" },
      { month: "2026-08", state: "none", at: null },
      { month: "2026-07", state: "none", at: null },
      { month: "2026-06", state: "none", at: null },
    ]);
    expect(t.row?.id).toBe("r-2026-11");
    expect(t.preview?.verdict).toBe("More calls.");
    expect(t.preview?.published).not.toBeNull();
    expect(t.defaultPeriod).toEqual({ start: "2026-11-01", end: "2026-11-30" });
  });

  it("opens a valid month param; junk falls back to last month", async () => {
    listMonthlyReports.mockResolvedValue([]);
    expect((await loadReportTab("agA", "c1", "2026-08", NOW)).month).toBe("2026-08");
    for (const junk of ["2026-12", "2020-01", "<script>", "", "2026-05"]) {
      expect((await loadReportTab("agA", "c1", junk, NOW)).month).toBe("2026-11");
    }
  });

  it("a month with no row has no row and no preview, and doesn't load the brand", async () => {
    listMonthlyReports.mockResolvedValue([]);
    const t = await loadReportTab("agA", "c1", "2026-02" as string, new Date("2026-03-10T00:00:00Z"));
    expect(t.row).toBeNull();
    expect(t.preview).toBeNull();
    expect(t.defaultPeriod).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(loadReportContext).not.toHaveBeenCalled();
  });
});

describe("reportReadyFor", () => {
  it("asks the store for last month's drafts", async () => {
    readyDraftClientIds.mockResolvedValue(new Set(["c1"]));
    expect(await reportReadyFor("agA", "c1", NOW)).toBe(true);
    expect(readyDraftClientIds).toHaveBeenCalledWith("agA", ["c1"], "2026-11");
    readyDraftClientIds.mockResolvedValue(new Set());
    expect(await reportReadyFor("agA", "c1", NOW)).toBe(false);
    readyDraftClientIds.mockRejectedValue(new Error("db down"));
    expect(await reportReadyFor("agA", "c1", NOW)).toBe(false);
  });
});
