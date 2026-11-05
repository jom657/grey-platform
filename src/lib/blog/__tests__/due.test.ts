const findMany = jest.fn();
const running = jest.fn(async () => [] as { clientAccountId: string }[]);
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { findMany: (...a: unknown[]) => findMany(...a) },
    blogContentRun: { findMany: () => running() },
  },
}));

jest.mock("@/lib/blog/content-runs", () => ({ expireStaleContentRuns: jest.fn() }));

import { expireStaleContentRuns } from "@/lib/blog/content-runs";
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

it("a client with a run started from the Content page isn't due", async () => {
  findMany.mockResolvedValue([
    { clientAccountId: "a", nextDueAt: null, manualRequestedAt: new Date("2026-11-02T09:50:00Z") },
    { clientAccountId: "b", nextDueAt: null, manualRequestedAt: null },
  ]);
  running.mockResolvedValueOnce([{ clientAccountId: "a" }]);
  const r = await filterDueBlogClients([{ id: "a" }, { id: "b" }], new Date("2026-11-02T10:00:00Z"));
  expect(r.due.map((c) => c.id)).toEqual(["b"]);
  expect(r.notDue).toBe(1);
});

it("expires stuck runs first, so a server restart can't skip a client forever", async () => {
  findMany.mockResolvedValue([]);
  const now = new Date("2026-11-02T10:00:00Z");
  await filterDueBlogClients([{ id: "a" }], now);
  expect(expireStaleContentRuns).toHaveBeenCalledWith(now);
});
