// Shared sub-project and column writes (shared client projects design). The team actions
// (src/actions/columns.ts, src/actions/subprojects.ts) pass `prisma`; the portal actions pass
// `tenantDb(agencyId)`. One copy of each rule lives here (CLAUDE.md: never two copies of the
// write logic). Every function takes the db handle, returns plain data, or throws StructureError
// with copy the caller can show as is.
//
// Writes set scalar fields only, and the sub-project's columns are separate creates inside one
// interactive transaction: tenantDb refuses nested relation writes. Queries stay to equality
// filters on scalar fields so both clients (and the unit-test fake) answer them the same way.
import { DEFAULT_COLUMNS } from "@/lib/agency-tasks/board";

export class StructureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StructureError";
  }
}

// The full Prisma delegate types of `prisma` and of the extended `TenantDb` don't unify, so the
// db handle is typed by hand: only the query shapes used below, one per method (overloads defeat
// the inference), with fixed selects so each client's own result types line up with these.
const SUB_SELECT = { id: true, projectId: true, isClientRequests: true, isEmailTasks: true, isMeetingNotes: true } as const;
const COL_SELECT = { id: true, projectId: true, subprojectId: true, isDone: true, color: true } as const;
const COL_LIST_SELECT = { id: true, position: true, isDone: true } as const;
const SUB_LIST_SELECT = { id: true, position: true } as const;
const ID_SELECT = { id: true } as const;

type SubRow = { id: string; projectId: string; isClientRequests: boolean; isEmailTasks: boolean; isMeetingNotes: boolean };
type ColRow = { id: string; projectId: string; subprojectId: string | null; isDone: boolean; color: string };
type ColListRow = { id: string; position: number; isDone: boolean };
type IdRow = { id: string };
type SubListRow = { id: string; position: number };

type SubprojectOps = {
  findFirst(args: { where: { id: string }; select: typeof SUB_SELECT }): Promise<SubRow | null>;
  findMany(args: { where: { projectId: string }; select: typeof SUB_LIST_SELECT }): Promise<SubListRow[]>;
  create(args: {
    data: { name: string; projectId: string; position: number; showOnReport: boolean };
    select: typeof ID_SELECT;
  }): Promise<IdRow>;
  update(args: { where: { id: string }; data: { name?: string; position?: number; showOnReport?: boolean } }): Promise<unknown>;
  delete(args: { where: { id: string } }): Promise<unknown>;
};

type ColumnOps = {
  findFirst(args: { where: { id: string }; select: typeof COL_SELECT }): Promise<ColRow | null>;
  findMany(args: { where: { subprojectId: string }; orderBy: { position: "asc" }; select: typeof COL_LIST_SELECT }): Promise<ColListRow[]>;
  create(args: {
    data: { name: string; color: string; position: number; isDone?: boolean; projectId: string; subprojectId: string };
    select: typeof ID_SELECT;
  }): Promise<IdRow>;
  update(args: { where: { id: string }; data: { name?: string; color?: string; position?: number; isDone?: boolean } }): Promise<unknown>;
  delete(args: { where: { id: string } }): Promise<unknown>;
  count(args: { where: { subprojectId: string; isDone: boolean } }): Promise<number>;
};

type TaskOps = {
  count(args: { where: { columnId: string } }): Promise<number>;
};

/** The delegates the helpers use; a transaction client of `prisma` or of `tenantDb` has them. */
export type StructureTx = { subproject: SubprojectOps; column: ColumnOps; task: TaskOps };
/** What `prisma` and `TenantDb` both satisfy: the delegates plus an interactive `$transaction`. */
export type StructureDb = StructureTx & {
  $transaction<R>(fn: (tx: StructureTx) => Promise<R>): Promise<R>;
};

export type SystemKind = "client-requests" | "email-tasks" | "meeting-notes" | null;
type SystemFlags = { isClientRequests: boolean; isEmailTasks: boolean; isMeetingNotes: boolean };

/** Which built-in group a sub-project is, if any. */
export function systemKindOf(s: SystemFlags): SystemKind {
  if (s.isClientRequests) return "client-requests";
  if (s.isEmailTasks) return "email-tasks";
  if (s.isMeetingNotes) return "meeting-notes";
  return null;
}

const SYSTEM_DELETE_MESSAGE: Record<Exclude<SystemKind, null>, string> = {
  "client-requests": "This group is used by client requests and can't be deleted",
  "email-tasks": "This group is used by email tasks and can't be deleted",
  "meeting-notes": "This group is used by meeting notes and can't be deleted",
};

export const SUBPROJECT_NAME_MAX = 80;
const SUBPROJECT_NAME_MESSAGE = "Give the sub-project a name";
const SUBPROJECT_NAME_LONG_MESSAGE = "Keep the name to 80 characters or fewer";
const COLUMN_NAME_MESSAGE = "Give the column a name";
const KEEP_DONE_MESSAGE = "Keep at least one Done column";
const NOT_EMPTY_MESSAGE = "Move or delete its tasks first";
const LIST_CHANGED_MESSAGE = "The list has changed. Refresh and try again";
const DEFAULT_COLUMN_COLOR = "#6366f1";
const DEFAULT_COLUMN_COLORS = ["#6366f1", "#f59e0b", "#22c55e"] as const;

/** A sub-project name, trimmed, 1–80 characters; else StructureError. */
export function cleanSubprojectName(name: string): string {
  const clean = (name ?? "").trim();
  if (!clean) throw new StructureError(SUBPROJECT_NAME_MESSAGE);
  if (clean.length > SUBPROJECT_NAME_MAX) throw new StructureError(SUBPROJECT_NAME_LONG_MESSAGE);
  return clean;
}

function columnName(name: string): string {
  const clean = (name ?? "").trim();
  if (!clean) throw new StructureError(COLUMN_NAME_MESSAGE);
  return clean;
}

async function findSubproject(db: StructureTx, id: string) {
  const sub = await db.subproject.findFirst({
    where: { id },
    select: SUB_SELECT,
  });
  if (!sub) throw new StructureError("Sub-project not found");
  return sub;
}

async function findColumn(db: StructureTx, id: string) {
  const col = await db.column.findFirst({
    where: { id },
    select: COL_SELECT,
  });
  if (!col) throw new StructureError("Column not found");
  return col;
}

/** True when `orderedIds` is exactly `ids` (same members, no repeats, nothing missing). */
function sameSet(ids: string[], orderedIds: string[]): boolean {
  if (ids.length !== orderedIds.length) return false;
  const want = new Set(ids);
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!want.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

// ── Sub-projects ──────────────────────────────────────────────────────────

/** A new sub-project at the end of the project, with To do / Doing / Done, in one transaction. */
export async function createSubprojectWithColumns(
  db: StructureDb,
  input: { projectId: string; name: string; showOnReport: boolean },
): Promise<{ id: string }> {
  const name = cleanSubprojectName(input.name);
  const { projectId } = input;
  return db.$transaction(async (tx) => {
    const siblings = await tx.subproject.findMany({ where: { projectId }, select: SUB_LIST_SELECT });
    const position = siblings.reduce((max, s) => Math.max(max, s.position), -1) + 1;
    const sub = await tx.subproject.create({
      data: { name, projectId, position, showOnReport: input.showOnReport },
      select: ID_SELECT,
    });
    for (const [i, col] of DEFAULT_COLUMNS.entries()) {
      await tx.column.create({
        data: {
          name: col.name,
          isDone: col.isDone,
          position: i,
          color: DEFAULT_COLUMN_COLORS[i] ?? DEFAULT_COLUMN_COLOR,
          projectId,
          subprojectId: sub.id,
        },
        select: ID_SELECT,
      });
    }
    return { id: sub.id };
  });
}

/** Renames a sub-project: trimmed, 1–80 characters. */
export async function renameSubproject(db: StructureDb, id: string, name: string): Promise<{ projectId: string }> {
  const clean = cleanSubprojectName(name);
  const sub = await findSubproject(db, id);
  await db.subproject.update({ where: { id: sub.id }, data: { name: clean } });
  return { projectId: sub.projectId };
}

/** Deletes a sub-project (its columns and tasks cascade). Without `allowSystem`, the built-in groups are refused. */
export async function deleteSubprojectChecked(
  db: StructureDb,
  id: string,
  opts: { allowSystem: boolean },
): Promise<{ projectId: string }> {
  const sub = await findSubproject(db, id);
  const kind = systemKindOf(sub);
  if (kind && !opts.allowSystem) throw new StructureError(SYSTEM_DELETE_MESSAGE[kind]);
  await db.subproject.delete({ where: { id: sub.id } });
  return { projectId: sub.projectId };
}

/** Sets sub-project positions to the order given; the ids must be exactly the project's sub-projects. */
export async function reorderSubprojectsIn(db: StructureDb, projectId: string, orderedIds: string[]): Promise<void> {
  const subs = await db.subproject.findMany({ where: { projectId }, select: SUB_LIST_SELECT });
  if (!sameSet(subs.map((s) => s.id), orderedIds)) throw new StructureError(LIST_CHANGED_MESSAGE);
  await db.$transaction(async (tx) => {
    for (const [index, id] of orderedIds.entries()) {
      await tx.subproject.update({ where: { id }, data: { position: index } });
    }
  });
}

/** Turns the sub-project's "Show on client report" switch on or off. */
export async function setShowOnReport(db: StructureDb, id: string, on: boolean): Promise<{ projectId: string }> {
  const sub = await findSubproject(db, id);
  await db.subproject.update({ where: { id: sub.id }, data: { showOnReport: on } });
  return { projectId: sub.projectId };
}

// ── Columns ───────────────────────────────────────────────────────────────

/**
 * A new column in the sub-project. `placement` "beforeDone" (default) puts it just before the
 * first Done column (last when there is none) and renumbers the columns after it; "end" puts it
 * after the last column (the team's add-column button).
 */
export async function createColumnIn(
  db: StructureDb,
  subprojectId: string,
  name: string,
  opts: { color?: string; placement?: "beforeDone" | "end" } = {},
): Promise<{ id: string; projectId: string }> {
  const clean = columnName(name);
  const sub = await findSubproject(db, subprojectId);
  const color = opts.color || DEFAULT_COLUMN_COLOR;
  return db.$transaction(async (tx) => {
    const cols = await tx.column.findMany({
      where: { subprojectId: sub.id },
      orderBy: { position: "asc" },
      select: COL_LIST_SELECT,
    });
    let position: number;
    if ((opts.placement ?? "beforeDone") === "end") {
      position = cols.length ? cols[cols.length - 1].position + 1 : 0;
    } else {
      const doneAt = cols.findIndex((c) => c.isDone);
      const insertAt = doneAt === -1 ? cols.length : doneAt;
      for (const [i, col] of cols.entries()) {
        const want = i < insertAt ? i : i + 1;
        if (col.position !== want) await tx.column.update({ where: { id: col.id }, data: { position: want } });
      }
      position = insertAt;
    }
    const created = await tx.column.create({
      data: { name: clean, color, position, projectId: sub.projectId, subprojectId: sub.id },
      select: ID_SELECT,
    });
    return { id: created.id, projectId: sub.projectId };
  });
}

/** Renames and/or recolours a column. A name, when given, must not be blank. */
export async function updateColumnIn(
  db: StructureDb,
  columnId: string,
  patch: { name?: string; color?: string },
): Promise<{ projectId: string; subprojectId: string | null }> {
  const data: { name?: string; color?: string } = {};
  if (patch.name !== undefined) data.name = columnName(patch.name);
  if (patch.color) data.color = patch.color;
  const col = await findColumn(db, columnId);
  if (Object.keys(data).length) await db.column.update({ where: { id: col.id }, data });
  return { projectId: col.projectId, subprojectId: col.subprojectId };
}

async function isLastDone(db: StructureTx, col: { isDone: boolean; subprojectId: string | null }): Promise<boolean> {
  if (!col.isDone || !col.subprojectId) return false;
  const done = await db.column.count({ where: { subprojectId: col.subprojectId, isDone: true } });
  return done <= 1;
}

/** Deletes an empty column. With `keepOneDone`, the sub-project's last Done column is refused. */
export async function deleteColumnChecked(
  db: StructureDb,
  columnId: string,
  opts: { keepOneDone: boolean },
): Promise<{ projectId: string; subprojectId: string | null }> {
  const col = await findColumn(db, columnId);
  const tasks = await db.task.count({ where: { columnId: col.id } });
  if (tasks > 0) throw new StructureError(NOT_EMPTY_MESSAGE);
  if (opts.keepOneDone && (await isLastDone(db, col))) throw new StructureError(KEEP_DONE_MESSAGE);
  await db.column.delete({ where: { id: col.id } });
  return { projectId: col.projectId, subprojectId: col.subprojectId };
}

/** Marks or unmarks a Done column (the database trigger follows). With `keepOneDone`, unmarking the last one is refused. */
export async function setColumnDoneIn(
  db: StructureDb,
  columnId: string,
  isDone: boolean,
  opts: { keepOneDone: boolean },
): Promise<{ projectId: string; subprojectId: string | null }> {
  const col = await findColumn(db, columnId);
  if (!isDone && opts.keepOneDone && (await isLastDone(db, col))) throw new StructureError(KEEP_DONE_MESSAGE);
  await db.column.update({ where: { id: col.id }, data: { isDone } });
  return { projectId: col.projectId, subprojectId: col.subprojectId };
}

/** Sets column positions to the order given; the ids must be exactly the sub-project's columns. */
export async function reorderColumnsIn(db: StructureDb, subprojectId: string, orderedIds: string[]): Promise<void> {
  const cols = await db.column.findMany({ where: { subprojectId }, orderBy: { position: "asc" }, select: COL_LIST_SELECT });
  if (!sameSet(cols.map((c) => c.id), orderedIds)) throw new StructureError(LIST_CHANGED_MESSAGE);
  await db.$transaction(async (tx) => {
    for (const [index, id] of orderedIds.entries()) {
      await tx.column.update({ where: { id }, data: { position: index } });
    }
  });
}
