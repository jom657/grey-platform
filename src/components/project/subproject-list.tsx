"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { SubprojectCard } from "./subproject-card";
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

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-lg font-semibold">Boards</h2>
          <p className="text-sm text-muted-foreground">
            {subprojects.length === 0
              ? "No boards yet"
              : `${subprojects.length} board${subprojects.length !== 1 ? "s" : ""}`}
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={() => setShowCreate(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Board
          </Button>
        )}
      </div>

      {subprojects.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <p className="text-muted-foreground mb-4">No boards have been created yet.</p>
          {canManage && (
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Create your first board
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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
        </div>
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
