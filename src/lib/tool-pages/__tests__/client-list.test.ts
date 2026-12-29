import { countByStatus, filterRows, keepOrder, matchesName, sortRows } from "../client-list";
import type { ToolClientRow, ToolStatus } from "../types";

const row = (businessName: string, status: ToolStatus, last: string | null = null): ToolClientRow => ({
  clientAccountId: businessName, businessName, status, problem: null, fixHref: null, last, next: null, mode: "",
});
const rows = [
  row("Interstate Roofing - Denver", "off", "2026-12-11T20:38:00.000Z"),
  row("Interstate Roofing - Tampa", "off"),
  row("5 Stars Roofing - Columbia", "on", "2026-07-31T13:25:00.000Z"),
  row("Acme Plumbing", "setup"),
];
const names = (r: ToolClientRow[]) => r.map((x) => x.businessName);

it("counts every status, zeros included", () => {
  expect(countByStatus(rows)).toEqual({ on: 1, off: 2, setup: 1, problem: 0 });
});

it("matches every word of the search in any order, ignoring case", () => {
  expect(matchesName("Interstate Roofing - Denver", "denver INTER")).toBe(true);
  expect(matchesName("Interstate Roofing - Denver", "denver tampa")).toBe(false);
  expect(matchesName("Anything", "   ")).toBe(true);
});

it("filters by search and status together", () => {
  expect(names(filterRows(rows, "roofing", "off"))).toEqual(["Interstate Roofing - Denver", "Interstate Roofing - Tampa"]);
  expect(filterRows(rows, "acme", "on")).toEqual([]);
});

it("keeps clients without a date at the bottom in both directions", () => {
  expect(names(sortRows(rows, { key: "last", dir: "desc" })).slice(0, 2)).toEqual(["Interstate Roofing - Denver", "5 Stars Roofing - Columbia"]);
  expect(names(sortRows(rows, { key: "last", dir: "asc" })).slice(0, 2)).toEqual(["5 Stars Roofing - Columbia", "Interstate Roofing - Denver"]);
});

it("a client keeps its place when its status changes, and a new one comes first", () => {
  const order = new Map([["A", 0], ["B", 1]]);
  expect(names(keepOrder([row("B", "problem"), row("C", "on"), row("A", "off")], order))).toEqual(["C", "A", "B"]);
});
