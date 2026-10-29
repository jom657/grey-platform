const findMany = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogAutomationConfig: { findMany: (...a: unknown[]) => findMany(...a) } },
}));

import { filterDueBlogClients } from "@/lib/blog/due";

it("keeps clients with no config, null nextDueAt, past nextDueAt or a live manual request", async () => {
  findMany.mockResolvedValue([
    { clientAccountId: "a", nextDueAt: new Date("2026-11-10"), manualRequestedAt: null },
    { clientAccountId: "b", nextDueAt: null, manualRequestedAt: null },
    { clientAccountId: "c", nextDueAt: new Date("2026-11-01"), manualRequestedAt: null },
    { clientAccountId: "d", nextDueAt: new Date("2026-11-10"), manualRequestedAt: new Date("2026-11-02T09:50:00Z") },
  ]);
  const r = await filterDueBlogClients(
    [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }],
    new Date("2026-11-02T10:00:00Z")
  );
  expect(r.due.map((c) => c.id)).toEqual(["b", "c", "d", "e"]);
  expect(r.notDue).toBe(1);
});

it("treats a stale manual request (over an hour old) as no request", async () => {
  findMany.mockResolvedValue([
    { clientAccountId: "a", nextDueAt: new Date("2026-11-10"), manualRequestedAt: new Date("2026-11-02T08:00:00Z") },
  ]);
  const r = await filterDueBlogClients([{ id: "a" }], new Date("2026-11-02T10:00:00Z"));
  expect(r.due).toEqual([]);
  expect(r.notDue).toBe(1);
});
