// The work panel's month choice: this month or last month, anything else is this month.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readWorkDone = jest.fn(async (..._a: unknown[]) => ({ items: [], more: 0 }));
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const listWorkItems = jest.fn(async (..._a: unknown[]) => []);
jest.mock("../work-done", () => ({ readWorkDone: (...a: unknown[]) => readWorkDone(...a) }));
jest.mock("../work-items", () => ({
  ...jest.requireActual("../work-items"),
  listWorkItems: (...a: unknown[]) => listWorkItems(...a),
  getPlan: jest.fn(async () => null),
}));

import { loadWorkPanelData, pickWorkMonth } from "../work-panel-data";

const NOW = new Date("2026-12-05T10:00:00Z");

it("accepts only this month or last month", () => {
  expect(pickWorkMonth("2026-11", NOW)).toBe("2026-11");
  expect(pickWorkMonth("2026-12", NOW)).toBe("2026-12");
  for (const bad of ["2026-10", "2027-01", "x", undefined, ["2026-11"]]) expect(pickWorkMonth(bad, NOW)).toBe("2026-12");
});

it("reads last month's automatic and hand-added items, with that month's date range", async () => {
  const r = await loadWorkPanelData("A", "c1", "2026-11", NOW);
  expect(r).toMatchObject({ month: "2026-11", current: "2026-12", previous: "2026-11", dateRange: { min: "2026-11-01", max: "2026-11-30" } });
  expect(readWorkDone).toHaveBeenCalledWith("A", "c1", "2026-11", expect.objectContaining({ includeHidden: true }));
  expect(listWorkItems).toHaveBeenCalledWith("A", "c1", "2026-11");
  const cur = await loadWorkPanelData("A", "c1", "2026-01", NOW);
  expect(cur).toMatchObject({ month: "2026-12", dateRange: { min: "2026-12-01", max: "2026-12-05" } });
});
