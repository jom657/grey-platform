"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Search, ArrowRight, Loader2 } from "lucide-react";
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
  moveTaskToProject,
} from "@/actions/tasks";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  taskId: string;
  currentProjectId: string;
  currentProjectName: string;
  /** Called after a successful move so the parent can close itself / refresh. */
  onMoved?: (newProjectId: string, newSubprojectId: string) => void;
}

interface ProjectOption {
  id: string;
  name: string;
}

export function MoveTaskToProjectDialog({
  open,
  onOpenChange,
  taskId,
  currentProjectId,
  currentProjectName,
  onMoved,
}: Props) {
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [pendingMove, startMove] = useTransition();
  const [movingTo, setMovingTo] = useState<string | null>(null);

  // Lazy-load the project list when the dialog opens. No-op when closed.
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setQuery("");
    listProjectsForReassignment()
      .then((rows) => setProjects(rows))
      .catch(() => toast.error("Failed to load projects"))
      .finally(() => setLoading(false));
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects
      .filter((p) => p.id !== currentProjectId)
      .filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [projects, currentProjectId, query]);

  const handleMove = (targetId: string, targetName: string) => {
    setMovingTo(targetId);
    startMove(async () => {
      const result = await moveTaskToProject(taskId, targetId);
      setMovingTo(null);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(`Moved to ${targetName}`);
      onOpenChange(false);
      if (result.newProjectId && result.newSubprojectId) {
        onMoved?.(result.newProjectId, result.newSubprojectId);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Move task to another project</DialogTitle>
          <DialogDescription>
            Currently in <span className="font-medium">{currentProjectName}</span>. Pick the project this task really belongs to — it will land in that project&apos;s matching board (Email Tasks or Meeting Notes, whichever the source was).
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            placeholder="Search projects…"
            className="pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={loading || pendingMove}
          />
        </div>

        <ScrollArea className="-mr-2 h-80 pr-2">
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading projects…
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {query.trim() ? "No projects match your search." : "No other projects available."}
            </div>
          ) : (
            <ul className="space-y-1">
              {filtered.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={pendingMove}
                    onClick={() => handleMove(p.id, p.name)}
                    className="group flex w-full items-center justify-between rounded-md border border-transparent px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="truncate">{p.name}</span>
                    {movingTo === p.id ? (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    ) : (
                      <ArrowRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
                    )}
                  </button>
                </li>
              ))}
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
