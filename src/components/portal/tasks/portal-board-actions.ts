import { toast } from "sonner";
import { createPortalTask, movePortalTask } from "@/actions/portal-tasks";
import type { BoardActions } from "@/components/board/board-actions";

/** True for an ok result; a failure shows its error as a toast (this includes "Preview is read-only"). */
export function reportResult(result: { ok: boolean; error?: string }): boolean {
  if (result.ok) return true;
  toast.error(result.error || "Something went wrong.");
  return false;
}

/** The actions the shared board uses in the agency portal: no column menu, no team extras. */
export function portalBoardActions(clientId: string, refresh?: () => void): BoardActions {
  return {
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
}
