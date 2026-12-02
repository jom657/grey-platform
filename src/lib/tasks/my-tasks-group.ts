// Pure helpers for the My Tasks board (safe for client and server).
export interface GroupableTask {
  column: { name: string; color: string; position: number; isDone: boolean };
}

export interface GroupedColumn<T> {
  id: string; // virtual column id = display name
  name: string;
  color: string;
  position: number;
  tasks: T[];
}

/**
 * Virtual id of the board's Done group. It cannot equal a real column name: column names
 * are free text but never contain a NUL character.
 */
export const DONE_GROUP_ID = "\u0000done";

/** A task's display column key: done columns share one group (decided by isDone, never by name). */
export function displayColumnName(t: GroupableTask): string {
  return t.column.isDone ? DONE_GROUP_ID : t.column.name;
}

export function appendToColumns<T extends GroupableTask>(
  columns: Pick<GroupedColumn<T>, "id" | "name" | "color" | "tasks">[],
  items: T[],
): Pick<GroupedColumn<T>, "id" | "name" | "color" | "tasks">[] {
  const positions = new Map<string, number>();
  const map = new Map(columns.map((c) => [c.id, { ...c, tasks: [...c.tasks] }]));
  const existing = new Set(columns.flatMap((c) => c.tasks.map((t) => (t as unknown as { id: string }).id)));
  for (const t of items) {
    if (existing.has((t as unknown as { id: string }).id)) continue;
    const key = displayColumnName(t);
    let col = map.get(key);
    if (!col) {
      col = { id: key, name: key === DONE_GROUP_ID ? "Done" : key, color: t.column.color, tasks: [] };
      map.set(key, col);
      positions.set(key, t.column.position);
    }
    col.tasks.push(t);
  }
  return Array.from(map.values());
}

/** Group a first page into display columns ordered by the project column position. */
export function groupMyTasks<T extends GroupableTask>(items: T[]) {
  const pos = new Map<string, number>();
  for (const t of items) {
    const k = displayColumnName(t);
    pos.set(k, Math.min(pos.get(k) ?? Infinity, t.column.position));
  }
  return appendToColumns<T>([], items).sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
}
