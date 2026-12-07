import { createTask, moveTask } from "@/actions/tasks";
import { reorderColumns, deleteColumn, setColumnDone } from "@/actions/columns";

/**
 * The server actions a board uses. The team board passes nothing and gets
 * `teamBoardActions`; the agency portal passes its own so it never touches
 * the team's actions.
 */
export type BoardActions = {
  createTask(
    projectId: string,
    subprojectId: string,
    columnId: string,
    formData: FormData
  ): Promise<{ error?: string }>;
  moveTask(taskId: string, columnId: string, position: number): Promise<unknown>;
  /** Absent: columns can't be reordered, renamed, marked done or deleted (no column menu, no add column). */
  columns?: {
    reorder: typeof reorderColumns;
    remove: typeof deleteColumn;
    setDone: typeof setColumnDone;
  };
  /**
   * Simple column editing by id (the agency portal): add, rename, recolour, mark Done, delete, reorder. Used
   * only when `columns` is absent; it brings its own column menu and add-column control. Each call
   * resolves true when saved and reports its own failure. Absent on the team board.
   */
  columnEdit?: {
    create(name: string): Promise<boolean>;
    rename(columnId: string, name: string): Promise<boolean>;
    /** `color` is `#rrggbb`. */
    recolor(columnId: string, color: string): Promise<boolean>;
    setDone(columnId: string, isDone: boolean): Promise<boolean>;
    remove(columnId: string): Promise<boolean>;
    reorder(orderedIds: string[]): Promise<boolean>;
  };
  /** Team-only card extras: bulk select, department chips. */
  teamExtras: boolean;
};

export const teamBoardActions: BoardActions = {
  createTask: createTask as BoardActions["createTask"],
  moveTask,
  columns: { reorder: reorderColumns, remove: deleteColumn, setDone: setColumnDone },
  teamExtras: true,
};
