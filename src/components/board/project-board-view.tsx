"use client";

import { ColumnWithTasks } from "@/types";
import { KanbanBoard } from "./kanban-board";
import { TaskFilterBar } from "./task-filter-bar";

interface ProjectBoardViewProps {
  initialColumns: ColumnWithTasks[];
  projectId: string;
  subprojectId: string;
  projectMembers: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  projectDepartments: { id: string; name: string }[];
  readOnly?: boolean;
}

export function ProjectBoardView({
  initialColumns,
  projectId,
  subprojectId,
  projectMembers,
  projectDepartments,
  readOnly = false,
}: ProjectBoardViewProps) {
  return (
    <>
      <TaskFilterBar
        projectMembers={projectMembers}
        projectDepartments={projectDepartments}
      />
      <div className="flex-1 min-h-0 overflow-x-auto overflow-y-auto md:overflow-y-hidden">
        <KanbanBoard
          initialColumns={initialColumns}
          projectId={projectId}
          subprojectId={subprojectId}
          readOnly={readOnly}
        />
      </div>
    </>
  );
}
