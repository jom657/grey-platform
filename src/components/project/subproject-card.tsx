"use client";

import { useState, useTransition } from "react";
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
import { FileText, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { deleteSubproject, setSubprojectShowOnReport } from "@/actions/subprojects";
import { SubprojectForm } from "./subproject-form";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SubprojectOverviewRow } from "@/components/board/subproject-overview";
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
    columns?: { id: string; name: string; position: number; isDone: boolean; color?: string; _count: { tasks: number } }[];
    overdue?: number;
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
        toast.success("Sub-project deleted");
        setShowDeleteDialog(false);
      }
    });
  };

  const members = subproject.members ?? [];
  const visibleMembers = members.slice(0, 3);
  const extraCount = members.length - visibleMembers.length;

  // The row's figures come from the columns, so they agree with the board (a task counts where its
  // column is, even if its own subprojectId drifted after a cross-sub-project move).
  const columns = (subproject.columns ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color ?? "#6366f1",
    isDone: c.isDone,
    count: c._count.tasks,
  }));

  const meta = (
    <>
      {subproject.department && (
        <Badge variant="secondary" className="text-[11.5px]">
          {subproject.department.name}
        </Badge>
      )}
      {hasClient && !showOnReport && (
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground">Not on report</span>
      )}
      {members.length > 0 && (
        <span className="flex -space-x-2" aria-label={`${members.length} member${members.length === 1 ? "" : "s"}`}>
          {visibleMembers.map((m) => (
            <UserAvatar key={m.id} name={m.name} image={m.image} className="h-6 w-6 border-2 border-card" />
          ))}
          {extraCount > 0 && (
            <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-card bg-muted text-[10px] font-medium">
              +{extraCount}
            </span>
          )}
        </span>
      )}
    </>
  );

  const menu = canManage ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 rounded-xl text-muted-foreground hover:text-foreground"
          aria-label={`Options for ${subproject.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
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
        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setShowDeleteDialog(true)}>
          <Trash2 className="mr-2 h-4 w-4" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  return (
    <>
      <SubprojectOverviewRow
        name={subproject.name}
        href={`/projects/${projectId}/${subproject.id}`}
        columns={columns}
        overdue={subproject.overdue ?? 0}
        description={subproject.description}
        meta={meta}
        menu={menu}
      />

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
            <AlertDialogTitle>Delete sub-project?</AlertDialogTitle>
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
