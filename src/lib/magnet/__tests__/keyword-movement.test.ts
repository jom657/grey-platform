jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => true }));

import { bucketKeywordMovement } from "../detailed-queries";

const row = (query: string, cur_impr: number, pri_impr: number, cur_pos: number, pri_pos: number) => ({
  query, cur_impr, pri_impr, cur_pos, pri_pos,
});

describe("bucketKeywordMovement", () => {
  it("sums positions gained and lost over every moved keyword", () => {
    const m = bucketKeywordMovement([
      row("a", 50, 50, 5, 12), // +7
      row("b", 20, 20, 8, 11.6), // +3.6
      row("c", 30, 30, 20, 15), // -5
      row("d", 30, 30, 10, 11), // 1 place: not a move
      row("e", 40, 0, 9, 0), // started showing
      row("f", 0, 40, 0, 7), // stopped showing
    ]);
    expect(m.counts).toEqual({
      gained: 1, lost: 1, improved: 2, declined: 1, positionsGained: 11, positionsLost: 5,
    });
    expect(m.improved.map((k: { query: string }) => k.query)).toEqual(["a", "b"]);
  });
});
