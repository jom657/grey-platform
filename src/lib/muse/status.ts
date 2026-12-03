// Friendly task status for Muse, derived from the board column. Boards have
// free-form column names, so "done" is the column's isDone flag and the first
// column counts as not started.

export type MuseTaskStatus = "todo" | "in_progress" | "done";

export function taskStatus(
  column: { isDone: boolean; position: number },
  firstColumnPosition: number
): MuseTaskStatus {
  if (column.isDone) return "done";
  if (column.position <= firstColumnPosition) return "todo";
  return "in_progress";
}
