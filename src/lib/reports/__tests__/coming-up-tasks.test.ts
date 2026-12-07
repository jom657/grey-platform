// readComingUpTasks: open, report-switch-on, unhidden tasks due today..today+30 (UTC, inclusive).
const hasTasks = jest.fn(async () => true);
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: (...a: []) => hasTasks(...a) }));
const hiddenSet = jest.fn(async () => new Set<string>());
jest.mock("../work-items", () => ({ listHidden: (...a: []) => hiddenSet(...a) }));
const findMany = jest.fn();
jest.mock("@/lib/tenant/db", () => ({ tenantDb: () => ({ task: { findMany } }) }));

import { readComingUpTasks } from "../coming-up-tasks";

const NOW = new Date("2026-12-10T12:00:00Z");
const row = (id: string, due: string) => ({ id, title: `T ${id}`, dueDate: new Date(`${due}T00:00:00Z`) });

beforeEach(() => {
  jest.clearAllMocks();
  hasTasks.mockResolvedValue(true);
  hiddenSet.mockResolvedValue(new Set());
  findMany.mockResolvedValue([row("a", "2026-12-10"), row("b", "2027-01-09")]);
});

it("queries open tasks in sub-projects with the report switch on due from today through today + 30 days", async () => {
  const out = await readComingUpTasks("B", "c1", NOW);
  expect(out).toEqual([
    { id: "a", title: "T a", dueDate: "2026-12-10" },
    { id: "b", title: "T b", dueDate: "2027-01-09" },
  ]);
  const arg = findMany.mock.calls[0][0];
  expect(arg.where).toMatchObject({ completedAt: null, subproject: { showOnReport: true }, project: { clientAccountId: "c1" } });
  expect(arg.where.dueDate.gte.toISOString()).toBe("2026-12-10T00:00:00.000Z"); // overdue 2026-12-09 excluded
  expect(arg.where.dueDate.lt.toISOString()).toBe("2027-01-10T00:00:00.000Z"); // 2027-01-10 excluded
  expect(arg.orderBy).toEqual([{ dueDate: "asc" }, { createdAt: "asc" }]);
});

it("skips hidden tasks", async () => {
  hiddenSet.mockResolvedValue(new Set(["TASK:a"]));
  expect((await readComingUpTasks("B", "c1", NOW)).map((r) => r.id)).toEqual(["b"]);
});

it("is empty and reads nothing when the feature is off", async () => {
  hasTasks.mockResolvedValue(false);
  expect(await readComingUpTasks("B", "c1", NOW)).toEqual([]);
  expect(findMany).not.toHaveBeenCalled();
});

it("returns at most 20", async () => {
  findMany.mockResolvedValue(Array.from({ length: 30 }, (_, i) => row(`t${i}`, "2026-12-20")));
  expect(await readComingUpTasks("B", "c1", NOW)).toHaveLength(20);
});
