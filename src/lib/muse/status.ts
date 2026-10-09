// Friendly task status for Muse, derived from the board column. Boards have
// free-form column names, so this follows the same "done words" rule as the
// MCP server and treats the first column as not started.

export type MuseTaskStatus = "todo" | "in_progress" | "done";

const DONE_WORDS = ["done", "complete", "completed", "finished"];

export function isDoneColumnName(name: string): boolean {
  const n = name.toLowerCase();
  return DONE_WORDS.some((w) => n.includes(w));
}

export function taskStatus(
  column: { name: string; position: number },
  firstColumnPosition: number
): MuseTaskStatus {
  if (isDoneColumnName(column.name)) return "done";
  if (column.position <= firstColumnPosition) return "todo";
  return "in_progress";
}
