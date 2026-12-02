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

/** A task's display column: done columns all show as "Done" (decided by isDone, never by name). */
export function displayColumnName(t: GroupableTask): string {
  return t.column.isDone ? "Done" : t.column.name;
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
      col = { id: key, name: key, color: t.column.color, tasks: [] };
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
