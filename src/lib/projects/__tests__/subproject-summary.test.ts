import {
  buildSubprojectSummaries,
  projectSummaryLine,
  projectTotals,
  startOfTodayUtc,
  summaryTotals,
} from "../subproject-summary";

const subs = [
  { id: "s1", name: "Agency tasks" },
  { id: "s2", name: "Website" },
];
const cols = [
  { id: "c2", name: "Done", color: "#22c55e", isDone: true, position: 2, subprojectId: "s1" },
  { id: "c1", name: "To do", color: "#6366f1", isDone: false, position: 0, subprojectId: "s1" },
  { id: "w1", name: "Backlog", color: "#ef4444", isDone: false, position: 0, subprojectId: "s2" },
];

describe("subproject summaries", () => {
  it("groups columns per sub-project in board order with their task counts", () => {
    const out = buildSubprojectSummaries(subs, cols, new Map([["c1", 3], ["c2", 1]]), new Map());
    expect(out[0].columns.map((c) => [c.name, c.count])).toEqual([["To do", 3], ["Done", 1]]);
    expect(out[1].columns.map((c) => [c.name, c.count])).toEqual([["Backlog", 0]]);
  });

  it("counts overdue only in open columns", () => {
    const out = buildSubprojectSummaries(subs, cols, new Map(), new Map([["c1", 2], ["c2", 5], ["w1", 1]]));
    expect(out.map((s) => s.overdue)).toEqual([2, 1]);
  });

  it("totals come from the columns; an empty board is 0%", () => {
    expect(summaryTotals([{ isDone: false, count: 3 }, { isDone: true, count: 1 }])).toEqual({ total: 4, done: 1, open: 3, pct: 25 });
    expect(summaryTotals([])).toEqual({ total: 0, done: 0, open: 0, pct: 0 });
  });

  it("project totals and the one-line summary", () => {
    const out = buildSubprojectSummaries(subs, cols, new Map([["c1", 3], ["c2", 1]]), new Map([["c1", 1]]));
    expect(projectTotals(out)).toMatchObject({ total: 4, open: 3, overdue: 1 });
    expect(projectSummaryLine(out)).toBe("2 sub-projects, 3 open tasks, 1 overdue.");
    expect(projectSummaryLine([out[1]])).toBe("1 sub-project, 0 open tasks.");
    const allDone = buildSubprojectSummaries([subs[0]], cols, new Map([["c2", 2]]), new Map());
    expect(projectSummaryLine(allDone)).toBe("1 sub-project, every task done.");
  });

  it("today starts at UTC midnight", () => {
    expect(startOfTodayUtc(new Date("2026-12-08T17:30:00Z")).toISOString()).toBe("2026-12-08T00:00:00.000Z");
  });
});
