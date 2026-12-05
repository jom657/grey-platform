/* eslint-disable @typescript-eslint/no-explicit-any */
// Two-agency fake tenantDb: each agency sees only its own clients and goal rows.
const goalRows: any[] = [];
const created: any[] = [];
const updates: any[] = [];
let createError: unknown = null;
const clients = [{ id: "cA", agencyId: "A" }];
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: { findFirst: jest.fn(async ({ where }: any) => clients.find((c) => c.id === where.id && c.agencyId === agencyId) ?? null) },
    clientGoals: {
      findFirst: jest.fn(async ({ where }: any) => goalRows.find((g) => g.clientAccountId === where.clientAccountId && g.agencyId === agencyId) ?? null),
      create: jest.fn(async ({ data }: any) => {
        if (createError) throw createError;
        created.push({ agencyId, ...data });
        return data;
      }),
      updateMany: jest.fn(async (args: any) => {
        updates.push({ agencyId, ...args });
        return { count: 1 };
      }),
    },
  }),
}));

import { getGoals, normalizeGoalFields, roadmapProgress, setGoals } from "../goals";

const FIELDS = { goal: "Rank first", strategy: null, roadmap90: null, roadmap3to6: null, roadmap7to9: null, roadmap12: null, startedOn: null };

beforeEach(() => {
  goalRows.length = 0;
  created.length = 0;
  updates.length = 0;
  createError = null;
});

describe("goals across agencies", () => {
  it("agency B can't write goals for agency A's client, and nothing is written", async () => {
    await expect(setGoals("B", "cA", FIELDS, "u1")).rejects.toThrow("Forbidden");
    expect(created).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("agency B reads null for agency A's goals", async () => {
    goalRows.push({ agencyId: "A", clientAccountId: "cA", goal: "Rank first", startedOn: null, updatedAt: new Date() });
    expect(await getGoals("B", "cA")).toBeNull();
    expect(await getGoals("A", "cA")).toMatchObject({ goal: "Rank first" });
  });

  it("creates the row for the owning agency", async () => {
    await setGoals("A", "cA", FIELDS, "u1");
    expect(created).toHaveLength(1);
    expect(updates).toHaveLength(0);
  });

  it("a double-click race (P2002 on create) falls back to an update", async () => {
    createError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    await setGoals("A", "cA", FIELDS, "u1");
    expect(updates).toHaveLength(1);
    expect(updates[0].data.goal).toBe("Rank first");
  });

  it("any other create error is rethrown", async () => {
    createError = new Error("db down");
    await expect(setGoals("A", "cA", FIELDS, "u1")).rejects.toThrow("db down");
  });

  it("updates in place when a row exists", async () => {
    goalRows.push({ agencyId: "A", clientAccountId: "cA", id: "g1" });
    await setGoals("A", "cA", FIELDS, "u1");
    expect(created).toHaveLength(0);
    expect(updates).toHaveLength(1);
  });
});

describe("roadmapProgress", () => {
  it("places the client in a phase by whole months since the start", () => {
    expect(roadmapProgress("2026-10-20", "2026-12-05")).toEqual({ phase: 0, month: 2, monthOfPhase: 2, fill: 0.5 });
    expect(roadmapProgress("2026-10-20", "2026-10-20")).toEqual({ phase: 0, month: 1, monthOfPhase: 1, fill: 0 });
    expect(roadmapProgress("2026-12-20", "2026-12-05")).toEqual({ phase: 0, month: 1, monthOfPhase: 1, fill: 0 });
    expect(roadmapProgress("2026-06-05", "2026-10-05")).toEqual({ phase: 1, month: 5, monthOfPhase: 2, fill: expect.closeTo(1 / 3, 2) });
    expect(roadmapProgress("2026-01-15", "2026-12-05")).toEqual({ phase: 3, month: 11, monthOfPhase: 3, fill: 1 });
  });
});

describe("normalizeGoalFields", () => {
  it("trims, turns empty into null and keeps a real start date", () => {
    expect(normalizeGoalFields({ goal: "  Rank first  ", strategy: "", startedOn: "2026-10-20" })).toEqual({
      goal: "Rank first",
      strategy: null,
      roadmap90: null,
      roadmap3to6: null,
      roadmap7to9: null,
      roadmap12: null,
      startedOn: "2026-10-20",
    });
  });

  it("refuses values that are too long or not a real date", () => {
    expect(() => normalizeGoalFields({ goal: "x".repeat(201) })).toThrow("The goal can be at most 200 characters");
    expect(() => normalizeGoalFields({ strategy: "x".repeat(4001) })).toThrow("can be at most 4,000 characters");
    expect(() => normalizeGoalFields({ startedOn: "2026-02-30" })).toThrow("Pick a real start date");
  });
});
