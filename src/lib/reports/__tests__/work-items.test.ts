/* eslint-disable @typescript-eslint/no-explicit-any */
// work-items without a database: date range, link cap and the double-click (P2002) race.
const create = jest.fn();
const updateMany = jest.fn(async () => ({ count: 1 }));
const findFirst = jest.fn(async (): Promise<any> => null);
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: () => ({
    clientAccount: { findFirst: jest.fn(async ({ where }: any) => ({ id: where.id })) },
    clientWorkItem: { create },
    clientPlan: { findFirst, create, updateMany, deleteMany: jest.fn() },
    clientWorkHidden: { findFirst, create, deleteMany: jest.fn() },
  }),
}));

import { addWorkItem, normalizeWorkUrl, setHidden, setPlan, workDateRange, workMonths } from "../work-items";

const NOW = new Date("2026-12-05T10:00:00Z");
const clash = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

beforeEach(() => {
  jest.clearAllMocks();
  create.mockResolvedValue({ id: "w1" });
  findFirst.mockResolvedValue(null);
});

describe("hand-added dates", () => {
  it("offers this month and last month, across a year end too", () => {
    expect(workMonths(NOW)).toEqual(["2026-12", "2026-11"]);
    expect(workMonths(new Date("2027-01-02T00:00:00Z"))).toEqual(["2027-01", "2026-12"]);
  });

  it("limits the date field to the selected month, never after today", () => {
    expect(workDateRange("2026-12", NOW)).toEqual({ min: "2026-12-01", max: "2026-12-05" });
    expect(workDateRange("2026-11", NOW)).toEqual({ min: "2026-11-01", max: "2026-11-30" });
  });

  it("accepts a day in this month or last month up to today, refuses anything else and writes nothing", async () => {
    await expect(addWorkItem("A", "c1", { doneOn: "2026-12-05", title: "t" }, "u", NOW)).resolves.toEqual({ id: "w1" });
    await expect(addWorkItem("A", "c1", { doneOn: "2026-11-01", title: "t" }, "u", NOW)).resolves.toEqual({ id: "w1" });
    expect(create).toHaveBeenCalledTimes(2);
    create.mockClear();
    await expect(addWorkItem("A", "c1", { doneOn: "2026-10-31", title: "t" }, "u", NOW)).rejects.toThrow("Pick a date in this month or last month");
    await expect(addWorkItem("A", "c1", { doneOn: "2026-12-06", title: "t" }, "u", NOW)).rejects.toThrow("The date can't be in the future");
    await expect(addWorkItem("A", "c1", { doneOn: "2025-12-05", title: "t" }, "u", NOW)).rejects.toThrow("Pick a date in this month or last month");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("links", () => {
  it("caps a link at 2,000 characters", () => {
    const base = "https://x.test/";
    expect(normalizeWorkUrl(base + "a".repeat(2000 - base.length))).toHaveLength(2000);
    expect(() => normalizeWorkUrl(base + "a".repeat(2001 - base.length))).toThrow("Links can be at most 2,000 characters");
  });
});

describe("double click", () => {
  it("setHidden treats a unique clash on create as done", async () => {
    create.mockRejectedValueOnce(clash);
    await expect(setHidden("A", "c1", "BLOG_POST", "b1", true, "u")).resolves.toBeUndefined();
    create.mockRejectedValueOnce(new Error("db down"));
    await expect(setHidden("A", "c1", "BLOG_POST", "b1", true, "u")).rejects.toThrow("db down");
  });

  it("setPlan keeps this text on the row a second save created first", async () => {
    create.mockRejectedValueOnce(clash);
    await expect(setPlan("A", "c1", "Two posts", "u")).resolves.toBeUndefined();
    expect(updateMany).toHaveBeenCalledWith({ where: { clientAccountId: "c1" }, data: { body: "Two posts", updatedById: "u" } });
    create.mockRejectedValueOnce(new Error("db down"));
    await expect(setPlan("A", "c1", "Two posts", "u")).rejects.toThrow("db down");
  });
});
