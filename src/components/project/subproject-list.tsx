"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FolderKanban, Plus } from "lucide-react";
import { SubprojectCard } from "./subproject-card";
import { SubprojectOverviewList } from "@/components/board/subproject-overview";
import { projectSummaryLine } from "@/lib/projects/subproject-summary";
import { SubprojectForm } from "./subproject-form";
import { SubprojectType } from "@/types";

type ProjectMember = { id: string; name: string | null; email: string; image: string | null };

interface SubprojectListProps {
  projectId: string;
  subprojects: SubprojectType[];
  departments: { id: string; name: string }[];
  projectMembers: ProjectMember[];
  canManage: boolean;
  /** The project is linked to a client: sub-projects get the "Show on client report" switch. */
  hasClient?: boolean;
}

export function SubprojectList({
  projectId,
  subprojects,
  departments,
  projectMembers,
  canManage,
  hasClient = false,
}: SubprojectListProps) {
  const [showCreate, setShowCreate] = useState(false);

  // The project's one-line summary, from the same figures the rows show.
  const summaries = subprojects.map((sp) => ({
    id: sp.id,
    name: sp.name,
    overdue: sp.overdue ?? 0,
    columns: (sp.columns ?? []).map((c) => ({ id: c.id, name: c.name, color: c.color ?? "", isDone: c.isDone, count: c._count.tasks })),
  }));

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Sub-projects</h2>
          <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
            {subprojects.length === 0 ? "No sub-projects yet." : projectSummaryLine(summaries)}
          </p>
        </div>
        {canManage && subprojects.length > 0 && (
          <Button variant="outline" onClick={() => setShowCreate(true)} className="gap-1.5">
            <Plus className="h-4 w-4" />
            New sub-project
          </Button>
        )}
      </div>

      {subprojects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/60 px-6 py-16 text-center">
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20">
            <FolderKanban className="h-5 w-5 text-primary" />
          </div>
          <p className="font-semibold">No sub-projects yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Split the work into sub-projects, such as Website or Local SEO. Each one gets its own board.
          </p>
          {canManage && (
            <Button onClick={() => setShowCreate(true)} className="mt-5 gap-1.5">
              <Plus className="h-4 w-4" />
              New sub-project
            </Button>
          )}
        </div>
      ) : (
        <SubprojectOverviewList>
          {subprojects.map((sp) => (
            <SubprojectCard
              key={sp.id}
              subproject={sp}
              projectId={projectId}
              departments={departments}
              projectMembers={projectMembers}
              canManage={canManage}
              hasClient={hasClient}
            />
          ))}
        </SubprojectOverviewList>
      )}

      <SubprojectForm
        open={showCreate}
        onOpenChange={setShowCreate}
        projectId={projectId}
        departments={departments}
        projectMembers={projectMembers}
      />
    </div>
  );
}
