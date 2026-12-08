import { toast } from "sonner";
import { createPortalTask, movePortalTask } from "@/actions/portal-tasks";
import {
  createPortalColumn,
  deletePortalColumn,
  reorderPortalColumns,
  setPortalColumnDone,
  updatePortalColumn,
} from "@/actions/portal-projects";
import type { BoardActions } from "@/components/board/board-actions";

/** True for an ok result; a failure shows its error as a toast (this includes the read-only message). */
export function reportResult(result: { ok: boolean; error?: string }): boolean {
  if (result.ok) return true;
  toast.error(result.error || "Something went wrong.");
  return false;
}

type Options = {
  /** The real sub-project on show; null or absent for the virtual one (no columns to edit yet). */
  subprojectId?: string | null;
  /** Column editing on (off when read-only). */
  editColumns?: boolean;
};

function columnEditFor(subprojectId: string, refresh?: () => void): NonNullable<BoardActions["columnEdit"]> {
  // Success refreshes to show the server's board; a refused reorder refreshes too, to undo the optimistic move.
  const run = async (p: Promise<{ ok: boolean; error?: string }>, refreshOnFail = false) => {
    const ok = reportResult(await p);
    if (ok || refreshOnFail) refresh?.();
    return ok;
  };
  return {
    create: (name) => run(createPortalColumn(subprojectId, name)),
    rename: (columnId, name) => run(updatePortalColumn(columnId, { name })),
    recolor: (columnId, color) => run(updatePortalColumn(columnId, { color })),
    setDone: (columnId, isDone) => run(setPortalColumnDone(columnId, isDone)),
    remove: (columnId) => run(deletePortalColumn(columnId)),
    reorder: (orderedIds) => run(reorderPortalColumns(subprojectId, orderedIds), true),
  };
}

/** The actions the shared board uses in the agency portal: no team column menu, no team extras. */
export function portalBoardActions(clientId: string, refresh?: () => void, opts: Options = {}): BoardActions {
  const actions: BoardActions = {
    async createTask(_projectId, _subprojectId, columnId, formData) {
      const title = String(formData.get("title") ?? "");
      const res = await createPortalTask(clientId, columnId, title);
      if (!reportResult(res)) return { error: "error" in res ? res.error : "Something went wrong." };
      refresh?.();
      return {};
    },
    async moveTask(taskId, columnId, position) {
      const res = await movePortalTask(taskId, columnId, position);
      // On failure the refresh puts the card back where the server has it.
      if (!reportResult(res)) refresh?.();
      return res;
    },
    teamExtras: false,
  };
  if (opts.editColumns && opts.subprojectId) actions.columnEdit = columnEditFor(opts.subprojectId, refresh);
  return actions;
}
