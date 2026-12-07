"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { Columns3, FileText, MoreVertical, Pencil, Trash2 } from "lucide-react";
import { deleteSubproject, setSubprojectShowOnReport } from "@/actions/subprojects";
import { SubprojectForm } from "./subproject-form";
import { UserAvatar } from "@/components/shared/user-avatar";
import { toast } from "sonner";

type ProjectMember = { id: string; name: string | null; email: string; image: string | null };

interface SubprojectCardProps {
  subproject: {
    id: string;
    name: string;
    description: string | null;
    departmentId: string | null;
    showOnReport?: boolean;
    department?: { id: string; name: string } | null;
    members?: ProjectMember[];
    _count?: { tasks: number; columns: number };
    columns?: { id: string; name: string; position: number; isDone: boolean; _count: { tasks: number } }[];
  };
  projectId: string;
  departments: { id: string; name: string }[];
  projectMembers: ProjectMember[];
  canManage: boolean;
  /** The project is linked to a client: shows the "Show on client report" switch. */
  hasClient?: boolean;
}

export function SubprojectCard({
  subproject,
  projectId,
  departments,
  projectMembers,
  canManage,
  hasClient = false,
}: SubprojectCardProps) {
  const [showEdit, setShowEdit] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [showOnReport, setShowOnReport] = useState(subproject.showOnReport ?? false);
  const [isSavingReport, startReportTransition] = useTransition();

  const handleShowOnReport = (on: boolean) => {
    const previous = showOnReport;
    setShowOnReport(on);
    startReportTransition(async () => {
      const result = await setSubprojectShowOnReport(subproject.id, on);
      if (result.error) {
        setShowOnReport(previous);
        toast.error(result.error);
      }
    });
  };

  const handleDelete = () => {
    startTransition(async () => {
      const result = await deleteSubproject(subproject.id);
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success("Subproject deleted");
        setShowDeleteDialog(false);
      }
    });
  };

  const members = subproject.members ?? [];
  const visibleMembers = members.slice(0, 3);
  const extraCount = members.length - visibleMembers.length;

  const cols = subproject.columns ?? [];

  // Total and done are BOTH computed from the columns array so the
  // numbers are self-consistent with what the kanban board displays.
  // (Reading subproject._count.tasks directly produced inversions like
  //  125% complete when a task's subprojectId and its column's
  //  subprojectId got out of sync from a cross-subproject move.)
  const totalTasks = cols.reduce((sum, c) => sum + c._count.tasks, 0);

  // A column is done when its isDone flag is set (Column menu on the board).
  const doneTasks = cols
    .filter((c) => c.isDone)
    .reduce((sum, c) => sum + c._count.tasks, 0);

  // Clamp to [0, 100] as a final safety net in case some other invariant
  // gets violated; the cause-fix above should make this never trigger.
  const completionPct =
    totalTasks > 0
      ? Math.min(100, Math.max(0, Math.round((doneTasks / totalTasks) * 100)))
      : 0;

  return (
    <>
      <Card className="group h-full transition-all duration-200 hover:shadow-lg hover:scale-[1.02] hover:border-primary/50">
        <CardHeader className="p-4 pb-2">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <Link
              href={`/projects/${projectId}/${subproject.id}`}
              className="flex items-center gap-2 flex-1 min-w-0 group/link"
            >
              <Columns3 className="h-5 w-5 text-primary shrink-0 transition-transform duration-200 group-hover/link:scale-110" />
              <CardTitle title={subproject.name} className="text-base font-semibold truncate min-w-0">{subproject.name}</CardTitle>
            </Link>
            {canManage && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MoreVertical className="h-4 w-4" />
                    <span className="sr-only">Open menu</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setShowEdit(true)}>
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit
                  </DropdownMenuItem>
                  {hasClient && (
                    <DropdownMenuItem
                      // Keep the menu open: the switch is the control, not a command.
                      onSelect={(e) => {
                        e.preventDefault();
                        if (!isSavingReport) handleShowOnReport(!showOnReport);
                      }}
                      role="menuitemcheckbox"
                      aria-checked={showOnReport}
                      className="justify-between gap-3"
                    >
                      <span className="flex items-center">
                        <FileText className="mr-2 h-4 w-4" />
                        Show on client report
                      </span>
                      <Switch
                        size="sm"
                        checked={showOnReport}
                        disabled={isSavingReport}
                        aria-hidden
                        tabIndex={-1}
                        className="pointer-events-none"
                      />
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => setShowDeleteDialog(true)}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </CardHeader>
        <Link href={`/projects/${projectId}/${subproject.id}`}>
          <CardContent className="px-4 pb-4 pt-0">
            {subproject.description && (
              <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                {subproject.description}
              </p>
            )}
            {totalTasks > 0 && (
              <div className="mb-3 space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-muted-foreground tabular-nums">
                    <span className="font-medium text-foreground">{doneTasks}</span>
                    {" / "}
                    <span className="font-medium text-foreground">{totalTasks}</span>
                    {" tasks done"}
                  </span>
                  <span className="tabular-nums font-medium text-foreground">{completionPct}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-green-500 transition-all duration-300"
                    style={{ width: `${completionPct}%` }}
                  />
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <span>{totalTasks} task{totalTasks !== 1 ? "s" : ""}</span>
                <span>{cols.length} column{cols.length !== 1 ? "s" : ""}</span>
              </div>
              <div className="flex items-center gap-2">
                {members.length > 0 && (
                  <div className="flex -space-x-2">
                    {visibleMembers.map((m) => (
                      <UserAvatar
                        key={m.id}
                        name={m.name}
                        image={m.image}
                        className="h-6 w-6 border-2 border-background"
                      />
                    ))}
                    {extraCount > 0 && (
                      <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-[10px] font-medium border-2 border-background">
                        +{extraCount}
                      </div>
                    )}
                  </div>
                )}
                {subproject.department && (
                  <Badge variant="secondary" className="text-xs">
                    {subproject.department.name}
                  </Badge>
                )}
              </div>
            </div>
          </CardContent>
        </Link>
      </Card>

      {showEdit && (
        <SubprojectForm
          open={showEdit}
          onOpenChange={setShowEdit}
          projectId={projectId}
          departments={departments}
          projectMembers={projectMembers}
          editSubproject={{
            id: subproject.id,
            name: subproject.name,
            description: subproject.description,
            departmentId: subproject.departmentId,
            memberIds: members.map((m) => m.id),
          }}
        />
      )}

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete subproject?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete &quot;{subproject.name}&quot; and all its columns and tasks.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isPending ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
