// Shared shapes for agency tasks: the default columns, the not-found error and the board row types.
// The client project scope (loading, ensuring and asserting) lives in ./project.
import type { Priority } from "@prisma/client";

/** A new board's columns: the same names and colours as the team's (`src/actions/subprojects.ts`). */
export const DEFAULT_COLUMNS: readonly { name: "To Do" | "In Progress" | "Done"; color: string; isDone: boolean }[] = [
  { name: "To Do", color: "#6366f1", isDone: false },
  { name: "In Progress", color: "#f59e0b", isDone: false },
  { name: "Done", color: "#22c55e", isDone: true },
];

export class AgencyTaskNotFound extends Error {
  constructor() {
    super("Task not found");
    this.name = "AgencyTaskNotFound";
  }
}

export type AgencyTaskRow = {
  id: string;
  title: string;
  description: string | null;
  priority: Priority;
  dueDate: Date | null;
  position: number;
  columnId: string;
  completedAt: Date | null;
  commentCount: number;
  linkCount: number;
  onReport: boolean;
};
/** The colour every new column gets (the `Column.color` default). */
export const DEFAULT_COLUMN_COLOR = "#6366f1";

/** `color` is the column's `#rrggbb` colour (virtual columns use DEFAULT_COLUMN_COLOR). */
export type AgencyColumn = { id: string; name: string; position: number; isDone: boolean; color: string; tasks: AgencyTaskRow[] };
export type AgencyBoard = { projectId: string | null; subprojectId: string | null; columns: AgencyColumn[] };
