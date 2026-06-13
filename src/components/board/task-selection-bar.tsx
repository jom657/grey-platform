"use client";

import { useMemo, useState } from "react";
import { CheckSquare, FolderInput, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTaskSelectionStore } from "@/stores/task-selection-store";
import { MoveTaskToProjectDialog } from "@/components/task/move-task-to-project-dialog";
import { BulkAssignPopover } from "@/components/board/bulk-assign-popover";

/**
 * Floating bottom-center action bar that appears when 1+ tasks are
 * selected. Surfaces bulk actions (currently: Move to project). Mounted
 * once at the dashboard layout level so selection state is available
 * across every board page.
 *
 * Returns null when nothing is selected — the bar slides in via
 * Tailwind transition when count > 0.
 */
export function TaskSelectionBar() {
  const selectedIds = useTaskSelectionStore((s) => s.selectedIds);
  const clear = useTaskSelectionStore((s) => s.clear);
  const [isMoveDialogOpen, setIsMoveDialogOpen] = useState(false);

  const count = selectedIds.size;
  const taskIdsArr = useMemo(() => Array.from(selectedIds), [selectedIds]);
  if (count === 0) return null;

  return (
    <>
      <div
        role="region"
        aria-label="Bulk task actions"
        className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 animate-in fade-in slide-in-from-bottom-2 duration-200"
      >
        <div className="flex items-center gap-2 rounded-full border border-border/70 bg-background/95 px-3 py-2 shadow-lg backdrop-blur">
          <div className="flex items-center gap-2 px-2 text-sm font-medium">
            <CheckSquare className="h-4 w-4 text-primary" />
            <span>
              {count} task{count === 1 ? "" : "s"} selected
            </span>
          </div>

          <div className="h-5 w-px bg-border/70" />

          <BulkAssignPopover
            taskIds={taskIdsArr}
            onApplied={clear}
            trigger={
              <Button type="button" size="sm" variant="secondary">
                <UserPlus className="mr-1.5 h-4 w-4" />
                Assign
              </Button>
            }
          />

          <Button
            type="button"
            size="sm"
            onClick={() => setIsMoveDialogOpen(true)}
          >
            <FolderInput className="mr-1.5 h-4 w-4" />
            Move to project
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={clear}
            aria-label="Clear selection"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <MoveTaskToProjectDialog
        open={isMoveDialogOpen}
        onOpenChange={setIsMoveDialogOpen}
        taskIds={taskIdsArr}
        onMoved={() => {
          clear();
        }}
      />
    </>
  );
}
