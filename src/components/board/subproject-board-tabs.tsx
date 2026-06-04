"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Kanban, Activity, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { ProjectBoardView } from "./project-board-view";
import { TaskModal } from "@/components/task/task-modal";
import { ActivityFeed } from "@/components/activity/activity-feed";
import { ProjectOverview } from "@/components/project/project-overview";
import { useBoardStore } from "@/stores/board-store";
import type { ColumnWithTasks } from "@/types";
import type { ActivityEntry } from "@/actions/activity";
import type { FullOverview } from "@/actions/overview";

type Tab = "board" | "overview" | "activity";

interface SubprojectBoardTabsProps {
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
  activityEntries: ActivityEntry[];
  overview: FullOverview | null;
  canManage?: boolean;
  readOnly?: boolean;
  currentUserRole?: string | null;
}

export function SubprojectBoardTabs({
  initialColumns,
  projectId,
  subprojectId,
  projectMembers,
  projectDepartments,
  activityEntries,
  overview,
  canManage,
  readOnly = false,
  currentUserRole,
}: SubprojectBoardTabsProps) {
  const [tab, setTab] = useState<Tab>("board");

  // Deep-link: /projects/<p>/<sp>?taskId=<t> opens the task modal on mount.
  // Used by Discord notifications from the email-tasks pipeline so a click
  // on the embed lands directly on the task. Guarded with hasOpened so the
  // modal doesn't re-open after the user closes it manually.
  const searchParams = useSearchParams();
  const openTaskModal = useBoardStore((s) => s.openTaskModal);
  const [hasOpened, setHasOpened] = useState(false);
  useEffect(() => {
    if (hasOpened) return;
    const taskId = searchParams.get("taskId");
    if (!taskId) return;
    setTab("board");
    openTaskModal(taskId);
    setHasOpened(true);
  }, [searchParams, openTaskModal, hasOpened]);

  return (
    <div className="flex flex-col flex-1 overflow-y-auto md:overflow-hidden">
      {/* Tab nav */}
      <div className="border-b px-6 flex items-center gap-0.5 overflow-x-auto">
        {(
          [
            { id: "board",    label: "Board",    Icon: Kanban   },
            { id: "overview", label: "Overview", Icon: Info     },
            { id: "activity", label: "Activity", Icon: Activity },
          ] as { id: Tab; label: string; Icon: React.ElementType }[]
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              "relative inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap flex-shrink-0",
              "after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:rounded-t-full after:transition-colors",
              tab === id
                ? "text-foreground after:bg-primary"
                : "text-muted-foreground hover:text-foreground after:bg-transparent"
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* Content */}
      {tab === "board" && (
        <>
          <ProjectBoardView
            initialColumns={initialColumns}
            projectId={projectId}
            subprojectId={subprojectId}
            projectMembers={projectMembers}
            projectDepartments={projectDepartments}
            readOnly={readOnly}
          />
          <TaskModal
            projectMembers={projectMembers}
            projectDepartments={projectDepartments}
            projectId={projectId}
            readOnly={readOnly}
            currentUserRole={currentUserRole}
          />
        </>
      )}
      {tab === "overview" && (
        <div className="flex-1 overflow-y-auto">
          <ProjectOverview projectId={projectId} initialOverview={overview} group="subprojectOverview" canManage={canManage} />
        </div>
      )}
      {tab === "activity" && (
        <div className="flex-1 overflow-y-auto">
          <ActivityFeed entries={activityEntries} projectId={projectId} />
        </div>
      )}
    </div>
  );
}
