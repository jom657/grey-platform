"use client";

import { useState } from "react";
import { ColumnWithTasks } from "@/types";
import { KanbanBoard } from "./kanban-board";
import { TaskFilterBar } from "./task-filter-bar";
import { DepartmentProgressDashboard } from "./department-progress-dashboard";
import { Button } from "@/components/ui/button";
import { Building2, Columns3 } from "lucide-react";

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
}

export function ProjectBoardView({
  initialColumns,
  projectId,
  subprojectId,
  projectMembers,
  projectDepartments,
}: ProjectBoardViewProps) {
  const [view, setView] = useState<"board" | "departments">("board");

  return (
    <>
      {/* View toggle strip */}
      <div className="flex items-center gap-1 border-b px-6 py-2 bg-background/95">
        <Button
          variant={view === "board" ? "secondary" : "ghost"}
          size="sm"
          className="h-8"
          onClick={() => setView("board")}
        >
          <Columns3 className="h-4 w-4 mr-1.5" />
          Board
        </Button>
        {projectDepartments.length > 0 && (
          <Button
            variant={view === "departments" ? "secondary" : "ghost"}
            size="sm"
            className="h-8"
            onClick={() => setView("departments")}
          >
            <Building2 className="h-4 w-4 mr-1.5" />
            Overview
          </Button>
        )}
      </div>

      {view === "board" ? (
        <>
          <TaskFilterBar
            projectMembers={projectMembers}
            projectDepartments={projectDepartments}
          />
          <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden">
            <KanbanBoard initialColumns={initialColumns} projectId={projectId} subprojectId={subprojectId} />
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-hidden">
          <DepartmentProgressDashboard
            columns={initialColumns}
            projectDepartments={projectDepartments}
          />
        </div>
      )}
    </>
  );
}
