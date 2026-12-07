// Shared shapes for agency tasks: the default columns, the not-found error and the board row types.
// The client project scope (loading, ensuring and asserting) lives in ./project.
import type { Priority } from "@prisma/client";

export const DEFAULT_COLUMNS: readonly { name: "To do" | "Doing" | "Done"; isDone: boolean }[] = [
  { name: "To do", isDone: false },
  { name: "Doing", isDone: false },
  { name: "Done", isDone: true },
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
export type AgencyColumn = { id: string; name: string; position: number; isDone: boolean; tasks: AgencyTaskRow[] };
export type AgencyBoard = { projectId: string | null; subprojectId: string | null; columns: AgencyColumn[] };
