/**
 * @jest-environment node
 */
import type prisma from "@/lib/prisma";
import type { TenantDb } from "@/lib/tenant/db";
import {
  StructureError,
  createColumnIn,
  createSubprojectWithColumns,
  deleteColumnChecked,
  deleteSubprojectChecked,
  renameSubproject,
  reorderColumnsIn,
  reorderSubprojectsIn,
  setColumnDoneIn,
  setShowOnReport,
  updateColumnIn,
  type StructureDb,
} from "@/lib/projects/structure";

// Compile-time only: both the team's client and the portal's client are StructureDb.
export function _typeCheck(p: typeof prisma, t: TenantDb): StructureDb[] {
  return [p, t];
}

type Row = Record<string, unknown> & { id: string };

/** A tiny in-memory table answering the equality-only queries structure.ts makes. */
function table(rows: Row[]) {
  let seq = 0;
  const match = (row: Row, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  const sorted = (list: Row[], orderBy?: { position: "asc" | "desc" }) =>
    orderBy
      ? [...list].sort((a, b) => ((a.position as number) - (b.position as number)) * (orderBy.position === "desc" ? -1 : 1))
      : list;
  return {
    rows,
    findFirst: jest.fn(async (a: { where?: Record<string, unknown>; orderBy?: { position: "asc" | "desc" } }) =>
      sorted(rows.filter((r) => match(r, a.where)), a.orderBy)[0] ?? null),
    findMany: jest.fn(async (a: { where?: Record<string, unknown>; orderBy?: { position: "asc" | "desc" } }) =>
      sorted(rows.filter((r) => match(r, a.where)), a.orderBy)),
    count: jest.fn(async (a: { where?: Record<string, unknown> }) => rows.filter((r) => match(r, a.where)).length),
    create: jest.fn(async (a: { data: Record<string, unknown> }) => {
      const row = { id: `new${++seq}`, ...a.data } as Row;
      rows.push(row);
      return row;
    }),
    update: jest.fn(async (a: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = rows.find((r) => r.id === a.where.id);
      if (!row) throw new Error("P2025");
      Object.assign(row, a.data);
      return row;
    }),
    delete: jest.fn(async (a: { where: { id: string } }) => {
      const i = rows.findIndex((r) => r.id === a.where.id);
      if (i === -1) throw new Error("P2025");
      return rows.splice(i, 1)[0];
    }),
  };
}

const sub = (id: string, projectId: string, position: number, flags: Partial<Row> = {}): Row => ({
  id, projectId, position, name: id, showOnReport: false,
  isClientRequests: false, isEmailTasks: false, isMeetingNotes: false, ...flags,
});
const col = (id: string, subprojectId: string, position: number, isDone = false): Row => ({
  id, projectId: "p1", subprojectId, position, isDone, name: id, color: "#000000",
});

function fakeDb(seed: { subprojects?: Row[]; columns?: Row[]; tasks?: Row[] } = {}) {
  const t = {
    subproject: table(seed.subprojects ?? []),
    column: table(seed.columns ?? []),
    task: table(seed.tasks ?? []),
  };
  const db = { ...t, $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(t)) };
  return { db: db as unknown as StructureDb, t, raw: db };
}

async function refused(p: Promise<unknown>, message: string) {
  await expect(p).rejects.toThrow(StructureError);
  await expect(p).rejects.toThrow(message);
}

describe("sub-projects", () => {
  it("creates at the end with To Do / In Progress / Done as separate creates in one transaction", async () => {
    const { db, t, raw } = fakeDb({ subprojects: [sub("a", "p1", 0), sub("b", "p1", 4), sub("x", "p2", 9)] });
    const { id } = await createSubprojectWithColumns(db, { projectId: "p1", name: "  Launch  ", showOnReport: true });
    expect(raw.$transaction).toHaveBeenCalledTimes(1);
    const created = t.subproject.rows.find((r) => r.id === id)!;
    expect(created).toMatchObject({ name: "Launch", position: 5, projectId: "p1", showOnReport: true });
    const cols = t.column.rows.filter((c) => c.subprojectId === id);
    expect(cols.map((c) => [c.name, c.position, c.isDone])).toEqual([
      ["To Do", 0, false],
      ["In Progress", 1, false],
      ["Done", 2, true],
    ]);
    // Never a nested relation write: tenantDb refuses them.
    for (const call of t.subproject.create.mock.calls) expect(call[0].data).not.toHaveProperty("columns");
  });

  it("refuses a blank or over-80 name", async () => {
    const { db, t } = fakeDb({ subprojects: [sub("a", "p1", 0)] });
    await refused(createSubprojectWithColumns(db, { projectId: "p1", name: "   ", showOnReport: false }), "Give the sub-project a name");
    await refused(renameSubproject(db, "a", ""), "Give the sub-project a name");
    await refused(renameSubproject(db, "a", "x".repeat(81)), "Keep the name to 80 characters or fewer");
    await refused(createSubprojectWithColumns(db, { projectId: "p1", name: "x".repeat(81), showOnReport: false }), "Keep the name to 80 characters or fewer");
    expect(t.subproject.update).not.toHaveBeenCalled();
    await renameSubproject(db, "a", ` ${"y".repeat(80)} `);
    expect(t.subproject.rows[0].name).toBe("y".repeat(80));
  });

  it.each([
    ["isClientRequests", "This group is used by client requests and can't be deleted"],
    ["isEmailTasks", "This group is used by email tasks and can't be deleted"],
    ["isMeetingNotes", "This group is used by meeting notes and can't be deleted"],
  ])("refuses deleting a %s group without allowSystem, allows it with", async (flag, message) => {
    const { db, t } = fakeDb({ subprojects: [sub("s", "p1", 0, { [flag]: true })] });
    await refused(deleteSubprojectChecked(db, "s", { allowSystem: false }), message);
    expect(t.subproject.rows).toHaveLength(1);
    await expect(deleteSubprojectChecked(db, "s", { allowSystem: true })).resolves.toEqual({ projectId: "p1" });
    expect(t.subproject.rows).toHaveLength(0);
  });

  it("deletes a plain sub-project without allowSystem", async () => {
    const { db, t } = fakeDb({ subprojects: [sub("s", "p1", 0)] });
    await deleteSubprojectChecked(db, "s", { allowSystem: false });
    expect(t.subproject.rows).toHaveLength(0);
  });

  it("reorders only with exactly the project's sub-projects", async () => {
    const { db, t } = fakeDb({ subprojects: [sub("a", "p1", 0), sub("b", "p1", 1), sub("x", "p2", 0)] });
    await refused(reorderSubprojectsIn(db, "p1", ["b", "x"]), "The list has changed");
    await refused(reorderSubprojectsIn(db, "p1", ["b"]), "The list has changed");
    await refused(reorderSubprojectsIn(db, "p1", ["b", "b"]), "The list has changed");
    expect(t.subproject.update).not.toHaveBeenCalled();
    await reorderSubprojectsIn(db, "p1", ["b", "a"]);
    expect(t.subproject.rows.map((r) => [r.id, r.position])).toEqual([["a", 1], ["b", 0], ["x", 0]]);
  });

  it("sets the report switch", async () => {
    const { db, t } = fakeDb({ subprojects: [sub("a", "p1", 0)] });
    await expect(setShowOnReport(db, "a", true)).resolves.toEqual({ projectId: "p1" });
    expect(t.subproject.rows[0].showOnReport).toBe(true);
    await refused(setShowOnReport(db, "missing", true), "Sub-project not found");
  });
});

describe("columns", () => {
  it("inserts a new column before the first Done column and renumbers after it", async () => {
    const { db, t } = fakeDb({
      subprojects: [sub("s", "p1", 0)],
      columns: [col("todo", "s", 0), col("done", "s", 1, true), col("archive", "s", 2, true)],
    });
    const { id } = await createColumnIn(db, "s", " Review ");
    const order = [...t.column.rows].sort((a, b) => (a.position as number) - (b.position as number)).map((c) => c.id);
    expect(order).toEqual(["todo", id, "done", "archive"]);
    expect(t.column.rows.find((c) => c.id === id)).toMatchObject({ name: "Review", projectId: "p1", subprojectId: "s" });
  });

  it("adds last when there is no Done column, and at the end with placement end", async () => {
    const { db, t } = fakeDb({ subprojects: [sub("s", "p1", 0)], columns: [col("a", "s", 0), col("b", "s", 3)] });
    const first = await createColumnIn(db, "s", "C");
    expect(t.column.rows.find((c) => c.id === first.id)!.position).toBe(2);
    const { db: db2, t: t2 } = fakeDb({ subprojects: [sub("s", "p1", 0)], columns: [col("a", "s", 0), col("d", "s", 1, true)] });
    const end = await createColumnIn(db2, "s", "E", { placement: "end", color: "#123456" });
    expect(t2.column.rows.find((c) => c.id === end.id)).toMatchObject({ position: 2, color: "#123456" });
    expect(t2.column.rows.find((c) => c.id === "d")!.position).toBe(1);
  });

  it("refuses a blank column name", async () => {
    const { db } = fakeDb({ subprojects: [sub("s", "p1", 0)], columns: [col("a", "s", 0)] });
    await refused(createColumnIn(db, "s", "  "), "Give the column a name");
    await refused(updateColumnIn(db, "a", { name: "" }), "Give the column a name");
  });

  it("updates name and colour, keeping the colour when none is given", async () => {
    const { db, t } = fakeDb({ columns: [col("a", "s", 0)] });
    await updateColumnIn(db, "a", { name: " New ", color: "" });
    expect(t.column.rows[0]).toMatchObject({ name: "New", color: "#000000" });
  });

  it("refuses deleting a column with tasks, whatever keepOneDone", async () => {
    const { db, t } = fakeDb({ columns: [col("a", "s", 0), col("d", "s", 1, true)], tasks: [{ id: "t1", columnId: "a" }] });
    await refused(deleteColumnChecked(db, "a", { keepOneDone: false }), "Move or delete its tasks first");
    await refused(deleteColumnChecked(db, "a", { keepOneDone: true }), "Move or delete its tasks first");
    expect(t.column.rows).toHaveLength(2);
  });

  it("keeps the last Done column only with keepOneDone", async () => {
    const seed = () => ({ columns: [col("a", "s", 0), col("d", "s", 1, true), col("other", "s2", 0, true)] });
    const one = fakeDb(seed());
    await refused(deleteColumnChecked(one.db, "d", { keepOneDone: true }), "Keep at least one Done column");
    await refused(setColumnDoneIn(one.db, "d", false, { keepOneDone: true }), "Keep at least one Done column");
    expect(one.t.column.rows.find((c) => c.id === "d")!.isDone).toBe(true);

    const two = fakeDb(seed());
    await setColumnDoneIn(two.db, "d", false, { keepOneDone: false });
    expect(two.t.column.rows.find((c) => c.id === "d")!.isDone).toBe(false);
    const three = fakeDb(seed());
    await deleteColumnChecked(three.db, "d", { keepOneDone: false });
    expect(three.t.column.rows.map((c) => c.id)).toEqual(["a", "other"]);
  });

  it("allows deleting or unmarking a Done column when another remains", async () => {
    const { db, t } = fakeDb({ columns: [col("d1", "s", 0, true), col("d2", "s", 1, true)] });
    await setColumnDoneIn(db, "d1", false, { keepOneDone: true });
    expect(t.column.rows[0].isDone).toBe(false);
    await refused(deleteColumnChecked(db, "d2", { keepOneDone: true }), "Keep at least one Done column");
    await setColumnDoneIn(db, "d1", true, { keepOneDone: true });
    await deleteColumnChecked(db, "d2", { keepOneDone: true });
    expect(t.column.rows.map((c) => c.id)).toEqual(["d1"]);
  });

  it("reorders only with exactly the sub-project's columns", async () => {
    const { db, t } = fakeDb({ columns: [col("a", "s", 0), col("b", "s", 1), col("z", "s2", 0)] });
    await refused(reorderColumnsIn(db, "s", ["b", "z"]), "The list has changed");
    await refused(reorderColumnsIn(db, "s", ["a"]), "The list has changed");
    expect(t.column.update).not.toHaveBeenCalled();
    await reorderColumnsIn(db, "s", ["b", "a"]);
    expect(t.column.rows.map((c) => [c.id, c.position])).toEqual([["a", 1], ["b", 0], ["z", 0]]);
  });
});
