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

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readComingUpTasks = jest.fn(async (..._a: unknown[]) => [] as { id: string; title: string; dueDate: string }[]);
jest.mock("../coming-up-tasks", () => ({ readComingUpTasks: (...a: unknown[]) => readComingUpTasks(...a) }));
const getAgencyBrand = jest.fn(async (): Promise<{ name: string; logoUrl: string | null }> => ({ name: "Acme SEO", logoUrl: null }));
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand: () => getAgencyBrand() }));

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

it("the portal caller sees task titles in the agency's brand; the team page keeps them raw", async () => {
  readWorkDone.mockResolvedValue({
    items: [
      { day: "2026-12-02", kind: "TASK", text: "Magnet audit", url: null, ref: { kind: "TASK", refId: "t1" } },
      { day: "2026-12-03", kind: "BLOG_POST", text: "Magnet blog", url: null, ref: { kind: "BLOG_POST", refId: "b1" } },
    ],
    more: 0,
  } as never);
  readComingUpTasks.mockResolvedValue([{ id: "t2", title: "Call with Magnet Marketing", dueDate: "2026-12-10" }]);

  const portal = await loadWorkPanelData("A", "c1", undefined, NOW, { scrub: true });
  expect(portal.items.map((i) => i.text)).toEqual(["Acme SEO audit", "Magnet blog"]);
  expect(portal.upcoming[0].title).toBe("Call with Acme SEO");

  const team = await loadWorkPanelData("A", "c1", undefined, NOW);
  expect(team.items[0].text).toBe("Magnet audit");
  expect(team.upcoming[0].title).toBe("Call with Magnet Marketing");
});

it("a failed brand read still scrubs, to the neutral platform brand, and the panel renders", async () => {
  readWorkDone.mockResolvedValue({ items: [{ day: "2026-12-02", kind: "TASK", text: "Magnet audit", url: null, ref: { kind: "TASK", refId: "t1" } }], more: 0 } as never);
  readComingUpTasks.mockResolvedValue([]);
  getAgencyBrand.mockRejectedValueOnce(new Error("db down"));
  const { brandForAgency } = jest.requireActual("@/lib/platform/brand") as typeof import("@/lib/platform/brand");
  const r = await loadWorkPanelData("A", "c1", undefined, NOW, { scrub: true });
  expect(r.items[0].text).toBe(`${brandForAgency(null).name} audit`);
});
