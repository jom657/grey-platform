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

import { ensureEmailTasksSubproject, EMAIL_TASK_COLUMNS } from "../ensure-subproject";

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
        findFirst: prismaMocks.subprojectFindFirst,
      },
      column: { createMany: prismaMocks.columnCreateMany },
    }),
  );
});

describe("ensureEmailTasksSubproject", () => {
  it("returns existing subproject + New column when one already exists", async () => {
    prismaMocks.subprojectFindFirst.mockResolvedValueOnce({
      id: "sp-1",
      columns: [
        { id: "col-new", name: "New", position: 0 },
        { id: "col-done", name: "Done", position: 3 },
      ],
    });

    const result = await ensureEmailTasksSubproject("proj-1");
    expect(result).toEqual({ subprojectId: "sp-1", newColumnId: "col-new" });
    expect(prismaMocks.subprojectCreate).not.toHaveBeenCalled();
  });

  it("creates the subproject + 4 columns + returns the New column id", async () => {
    prismaMocks.subprojectFindFirst.mockResolvedValueOnce(null); // outer probe
    prismaMocks.subprojectCreate.mockResolvedValueOnce({ id: "sp-2" });
    prismaMocks.columnCreateMany.mockResolvedValueOnce({ count: 4 });
    prismaMocks.subprojectFindFirst.mockResolvedValueOnce({
      id: "sp-2",
      columns: [
        { id: "col-2-new", name: "New", position: 0 },
        { id: "col-2-rev", name: "In Review", position: 1 },
        { id: "col-2-prog", name: "In Progress", position: 2 },
        { id: "col-2-done", name: "Done", position: 3 },
      ],
    });

    const result = await ensureEmailTasksSubproject("proj-2");
    expect(result).toEqual({ subprojectId: "sp-2", newColumnId: "col-2-new" });
    expect(prismaMocks.subprojectCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: "proj-2",
        isEmailTasks: true,
        name: "Email Tasks",
      }),
    });
    expect(prismaMocks.columnCreateMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ name: "New", position: 0 }),
        expect.objectContaining({ name: "Done", position: 3 }),
      ]),
    });
  });

  it("throws when an existing subproject has no 'New' column", async () => {
    prismaMocks.subprojectFindFirst.mockResolvedValueOnce({
      id: "sp-3",
      columns: [{ id: "col-3-done", name: "Done", position: 0 }],
    });
    await expect(ensureEmailTasksSubproject("proj-3")).rejects.toThrow(
      "Email Tasks subproject has no landing column named 'New'",
    );
  });

  it("exports the 4 expected columns", () => {
    expect(EMAIL_TASK_COLUMNS.map((c) => c.name)).toEqual([
      "New",
      "In Review",
      "In Progress",
      "Done",
    ]);
  });
});
