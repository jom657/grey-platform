jest.mock("@/lib/prisma", () => {
  const subprojectFindFirst = jest.fn();
  const subprojectCreate = jest.fn();
  const columnCreateMany = jest.fn();
  const transaction = jest.fn();
  return {
    __esModule: true,
    default: {
      subproject: { findFirst: subprojectFindFirst, create: subprojectCreate },
      column: { createMany: columnCreateMany },
      $transaction: transaction,
    },
    __mocks: { subprojectFindFirst, subprojectCreate, columnCreateMany, transaction },
  };
});

import { ensureClientRequestsSubproject, CLIENT_TICKET_COLUMNS } from "../ensure-subproject";

const prismaMocks = (jest.requireMock("@/lib/prisma") as {
  __mocks: {
    subprojectFindFirst: jest.Mock;
    subprojectCreate: jest.Mock;
    columnCreateMany: jest.Mock;
    transaction: jest.Mock;
  };
}).__mocks;

beforeEach(() => {
  jest.clearAllMocks();
  prismaMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      subproject: {
        create: prismaMocks.subprojectCreate,
        // Inside the transaction the helper reads back through `tx`, not
        // through the outer prisma client. Mock the same fn on tx so the
        // mockResolvedValueOnce queue we set up at the prisma level still
        // drives the assertion.
        findFirst: prismaMocks.subprojectFindFirst,
      },
      column: { createMany: prismaMocks.columnCreateMany },
    }),
  );
});

describe("ensureClientRequestsSubproject", () => {
  it("returns the existing subproject + 'New' column when one is already present", async () => {
    prismaMocks.subprojectFindFirst.mockResolvedValue({
      id: "sp1",
      columns: [
        { id: "c1", name: "New", position: 0 },
        { id: "c2", name: "In Review", position: 1 },
      ],
    });

    const result = await ensureClientRequestsSubproject("p1");

    expect(result.subprojectId).toBe("sp1");
    expect(result.newColumnId).toBe("c1");
    expect(prismaMocks.subprojectCreate).not.toHaveBeenCalled();
  });

  it("creates the subproject + 4 columns on first call", async () => {
    prismaMocks.subprojectCreate.mockResolvedValue({ id: "sp-new" });
    prismaMocks.columnCreateMany.mockResolvedValue({ count: 4 });
    prismaMocks.subprojectFindFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "sp-new",
        columns: CLIENT_TICKET_COLUMNS.map((c, i) => ({ id: `col-${i}`, name: c.name, position: c.position })),
      });

    const result = await ensureClientRequestsSubproject("p1");

    expect(result.subprojectId).toBe("sp-new");
    expect(result.newColumnId).toBe("col-0");
    expect(prismaMocks.subprojectCreate).toHaveBeenCalledTimes(1);
    expect(prismaMocks.columnCreateMany).toHaveBeenCalledTimes(1);
  });

  it("uses the 'New' column regardless of its position", async () => {
    prismaMocks.subprojectFindFirst.mockResolvedValue({
      id: "sp1",
      columns: [
        { id: "c1", name: "Done", position: 0 },
        { id: "c2", name: "New", position: 3 },
      ],
    });

    const result = await ensureClientRequestsSubproject("p1");

    expect(result.newColumnId).toBe("c2");
  });

  it("throws if no 'New' column exists in an existing subproject", async () => {
    prismaMocks.subprojectFindFirst.mockResolvedValue({
      id: "sp1",
      columns: [{ id: "c1", name: "Backlog", position: 0 }],
    });

    await expect(ensureClientRequestsSubproject("p1")).rejects.toThrow(/landing column/i);
  });
});
