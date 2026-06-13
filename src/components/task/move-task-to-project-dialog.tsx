"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Search, ArrowRight, Loader2, ChevronLeft } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import {
  listProjectsForReassignment,
  listSubprojectsForReassignment,
  moveTaskToProject,
  moveTasksToProject,
} from "@/actions/tasks";

interface SingleProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  taskId: string;
  /** Source project id, used to filter the destination list. */
  currentProjectId: string;
  /** Display name for the current location, shown in the dialog header. */
  currentProjectName: string;
  /** Called after a successful move so the parent can close itself / refresh. */
  onMoved?: (newProjectId: string, newSubprojectId: string) => void;
  taskIds?: never;
}

interface BulkProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  taskIds: string[];
  taskId?: never;
  currentProjectId?: never;
  currentProjectName?: never;
  /** Called after a bulk move so the parent can refresh / clear selection. */
  onMoved?: () => void;
}

type Props = SingleProps | BulkProps;

interface ProjectOption {
  id: string;
  name: string;
}

interface SubprojectOption {
  id: string;
  name: string;
  isEmailTasks: boolean;
  isMeetingNotes: boolean;
  isClientRequests: boolean;
}

function subprojectKindBadge(s: SubprojectOption): string | null {
  if (s.isMeetingNotes) return "Meeting Notes";
  if (s.isEmailTasks) return "Email Tasks";
  if (s.isClientRequests) return "Client Requests";
  return null;
}

export function MoveTaskToProjectDialog(props: Props) {
  const { open, onOpenChange } = props;
  const isBulk = "taskIds" in props && props.taskIds !== undefined;
  const bulkCount = isBulk ? props.taskIds.length : 0;

  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);

  const [selectedProject, setSelectedProject] = useState<ProjectOption | null>(null);
  const [subprojects, setSubprojects] = useState<SubprojectOption[]>([]);
  const [subprojectsLoading, setSubprojectsLoading] = useState(false);

  const [query, setQuery] = useState("");
  const [pendingMove, startMove] = useTransition();
  const [movingTo, setMovingTo] = useState<string | null>(null);

  // Lazy-load the project list when the dialog opens. Reset all state too.
  useEffect(() => {
    if (!open) return;
    setProjectsLoading(true);
    setQuery("");
    setSelectedProject(null);
    setSubprojects([]);
    listProjectsForReassignment()
      .then((rows) => setProjects(rows))
      .catch(() => toast.error("Failed to load projects"))
      .finally(() => setProjectsLoading(false));
  }, [open]);

  // When a project is picked, fetch its subprojects.
  useEffect(() => {
    if (!selectedProject) return;
    setSubprojectsLoading(true);
    setQuery("");
    listSubprojectsForReassignment(selectedProject.id)
      .then((rows) => setSubprojects(rows))
      .catch(() => toast.error("Failed to load subprojects"))
      .finally(() => setSubprojectsLoading(false));
  }, [selectedProject]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects
      .filter((p) => isBulk || p.id !== props.currentProjectId)
      .filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [projects, isBulk, props, query]);

  const filteredSubprojects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return subprojects;
    return subprojects.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (subprojectKindBadge(s)?.toLowerCase().includes(q) ?? false),
    );
  }, [subprojects, query]);

  const handleMove = (targetSubprojectId: string, targetSubprojectName: string) => {
    if (!selectedProject) return;
    setMovingTo(targetSubprojectId);
    startMove(async () => {
      if (isBulk) {
        const result = await moveTasksToProject(
          props.taskIds,
          selectedProject.id,
          targetSubprojectId,
        );
        setMovingTo(null);

        if (result.movedCount === 0) {
          toast.error("Nothing moved. All tasks failed.");
          return;
        }
        if (result.failedCount > 0) {
          toast.warning(
            `Moved ${result.movedCount} of ${result.movedCount + result.failedCount} tasks to ${selectedProject.name} → ${targetSubprojectName}. ${result.failedCount} failed.`,
          );
          // eslint-disable-next-line no-console
          console.warn("[bulk move] failures:", result.failures);
        } else {
          toast.success(
            `Moved ${result.movedCount} task${result.movedCount === 1 ? "" : "s"} to ${selectedProject.name} → ${targetSubprojectName}`,
          );
        }
        onOpenChange(false);
        props.onMoved?.();
      } else {
        const result = await moveTaskToProject(
          props.taskId,
          selectedProject.id,
          targetSubprojectId,
        );
        setMovingTo(null);
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(`Moved to ${selectedProject.name} → ${targetSubprojectName}`);
        onOpenChange(false);
        if (result.newProjectId && result.newSubprojectId) {
          props.onMoved?.(result.newProjectId, result.newSubprojectId);
        }
      }
    });
  };

  const step = selectedProject ? "subproject" : "project";

  const dialogTitle =
    step === "project"
      ? isBulk
        ? `Move ${bulkCount} task${bulkCount === 1 ? "" : "s"} to a project`
        : "Move task to another project"
      : `Pick a board in ${selectedProject!.name}`;

  const dialogDescription =
    step === "project" ? (
      isBulk ? (
        <>
          Choose the destination project for the{" "}
          <span className="font-medium">{bulkCount}</span> selected task
          {bulkCount === 1 ? "" : "s"}. They&apos;ll all land in the same board.
        </>
      ) : (
        <>
          Currently in <span className="font-medium">{props.currentProjectName}</span>. Pick the project this task should move to.
        </>
      )
    ) : (
      <>
        Choose which board to drop the task{isBulk && "s"} into. {isBulk ? `All ${bulkCount}` : "The task"} will land in that board&apos;s first column.
      </>
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>{dialogDescription}</DialogDescription>
        </DialogHeader>

        {/* Back button shows on the subproject step */}
        {step === "subproject" && (
          <div className="-mt-2 -mb-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-muted-foreground"
              onClick={() => {
                setSelectedProject(null);
                setQuery("");
              }}
              disabled={pendingMove}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Back to projects
            </Button>
          </div>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            placeholder={step === "project" ? "Search projects…" : "Search boards…"}
            className="pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={projectsLoading || subprojectsLoading || pendingMove}
          />
        </div>

        <ScrollArea className="-mr-2 h-80 pr-2">
          {step === "project" ? (
            projectsLoading ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading projects…
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                {query.trim() ? "No projects match your search." : "No other projects available."}
              </div>
            ) : (
              <ul className="space-y-1">
                {filteredProjects.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={pendingMove}
                      onClick={() => setSelectedProject(p)}
                      className="group flex w-full items-center justify-between rounded-md border border-transparent px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="truncate">{p.name}</span>
                      <ArrowRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : subprojectsLoading ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading boards…
            </div>
          ) : filteredSubprojects.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {query.trim() ? "No boards match your search." : "This project has no boards yet."}
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredSubprojects.map((s) => {
                const badge = subprojectKindBadge(s);
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      disabled={pendingMove}
                      onClick={() => handleMove(s.id, s.name)}
                      className="group flex w-full items-center justify-between gap-3 rounded-md border border-transparent px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{s.name}</span>
                        {badge && (
                          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            {badge}
                          </span>
                        )}
                      </div>
                      {movingTo === s.id ? (
                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                      ) : (
                        <ArrowRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>

        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={pendingMove}
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
