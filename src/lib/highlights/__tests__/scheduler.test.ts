jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findMany: jest.fn() },
    monthlyHighlight: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));
jest.mock("../draft", () => ({ requestHighlightDraft: jest.fn(), runHighlightDraft: jest.fn() }));

import prisma from "@/lib/prisma";
import { magnetQuery } from "@/lib/magnet/db";
import { requestHighlightDraft, runHighlightDraft } from "../draft";
import { draftPreviousMonthForAll } from "../scheduler";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

it("drafts last month for each linked active client, one at a time, skipping done ones", async () => {
  db.project.findMany.mockResolvedValue([{ magnetClientId: 1 }, { magnetClientId: 2 }, { magnetClientId: 3 }]);
  (magnetQuery as jest.Mock).mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
  db.monthlyHighlight.findMany.mockResolvedValue([{ magnetClientId: 2 }]);
  (requestHighlightDraft as jest.Mock).mockImplementation(async (id: number) => ({ id: `h${id}`, started: true }));
  const order: string[] = [];
  (runHighlightDraft as jest.Mock).mockImplementation(async (id: string) => {
    order.push(`start ${id}`);
    await Promise.resolve();
    order.push(`end ${id}`);
  });

  const r = await draftPreviousMonthForAll(new Date("2026-10-04T18:00:00Z"));

  expect(r).toEqual({ drafted: 2, skipped: 1, failed: 0 });
  expect((requestHighlightDraft as jest.Mock).mock.calls).toEqual([
    [1, "2026-09", { inline: true }],
    [3, "2026-09", { inline: true }],
  ]);
  expect(order).toEqual(["start h1", "end h1", "start h3", "end h3"]);
  expect(db.monthlyHighlight.findMany.mock.calls[0][0].where).toMatchObject({
    month: "2026-09",
    status: { in: ["READY", "APPROVED", "DRAFTING"] },
  });
});

it("counts a client whose draft throws as failed and keeps going", async () => {
  db.project.findMany.mockResolvedValue([{ magnetClientId: 1 }, { magnetClientId: 2 }]);
  (magnetQuery as jest.Mock).mockResolvedValue([{ id: 1 }, { id: 2 }]);
  db.monthlyHighlight.findMany.mockResolvedValue([]);
  (requestHighlightDraft as jest.Mock)
    .mockRejectedValueOnce(new Error("db down"))
    .mockResolvedValueOnce({ id: "h2", started: true });
  (runHighlightDraft as jest.Mock).mockResolvedValue(undefined);

  expect(await draftPreviousMonthForAll(new Date("2026-10-04T18:00:00Z"))).toEqual({ drafted: 1, skipped: 0, failed: 1 });
});
