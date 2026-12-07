// What the portal shows of team-written text: sub-project names, column names and task titles go
// through sanitizeHouseName with the agency's brand (shared client projects design). Display only:
// saved text stays what the user typed. Comments are shown as written.
import { sanitizeHouseName } from "@/lib/platform/report-text";
import type { AgencyBoard } from "./board";

export function scrubBoard(board: AgencyBoard, brandName: string): AgencyBoard {
  return {
    ...board,
    columns: board.columns.map((col) => ({
      ...col,
      name: sanitizeHouseName(col.name, brandName),
      tasks: col.tasks.map((t) => ({ ...t, title: sanitizeHouseName(t.title, brandName) })),
    })),
  };
}

export function scrubName<T extends { name: string }>(row: T, brandName: string): T {
  return { ...row, name: sanitizeHouseName(row.name, brandName) };
}

export function scrubTitle<T extends { title: string }>(row: T, brandName: string): T {
  return { ...row, title: sanitizeHouseName(row.title, brandName) };
}
