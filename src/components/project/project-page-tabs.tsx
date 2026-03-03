"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SubprojectList } from "./subproject-list";
import { ProjectOverview } from "./project-overview";
import { ActivityFeed } from "@/components/activity/activity-feed";
import { SubprojectType } from "@/types";
import type { FullOverview } from "@/actions/overview";
import type { ActivityEntry } from "@/actions/activity";
import { cn } from "@/lib/utils";
import { Kanban, Info, Settings, Activity, ListChecks, KeyRound, Search, FileText, User } from "lucide-react";

type ProjectMember = { id: string; name: string | null; email: string; image: string | null };
type Tab = "boards" | "clientDetails" | "checklist" | "credentials" | "seoResearch" | "contentGmb" | "activity";

const STATUS_MAP: Record<string, { label: string; className: string }> = {
  ONBOARDING:  { label: "Onboarding",  className: "bg-blue-500/10 text-blue-500 border-blue-500/20" },
  IN_PROGRESS: { label: "In Progress", className: "bg-amber-500/10 text-amber-500 border-amber-500/20" },
  IN_REVIEW:   { label: "In Review",   className: "bg-purple-500/10 text-purple-500 border-purple-500/20" },
  COMPLETED:   { label: "Completed",   className: "bg-green-500/10 text-green-500 border-green-500/20" },
  CANCELED:    { label: "Canceled",    className: "bg-muted text-muted-foreground border-border" },
};

interface ProjectPageTabsProps {
  projectId: string;
  projectName: string;
  projectDescription: string | null;
  projectStatus: string;
  settingsHref: string | null;
  subprojects: SubprojectType[];
  departments: { id: string; name: string }[];
  projectMembers: ProjectMember[];
  canManage: boolean;
  overview: FullOverview | null;
  initialActivity: ActivityEntry[];
}

export function ProjectPageTabs({
  projectId,
  projectName,
  projectDescription,
  projectStatus,
  settingsHref,
  subprojects,
  departments,
  projectMembers,
  canManage,
  overview,
  initialActivity,
}: ProjectPageTabsProps) {
  const [tab, setTab] = useState<Tab>("boards");

  const status = STATUS_MAP[projectStatus] ?? STATUS_MAP.IN_PROGRESS;
  const visibleMembers = projectMembers.slice(0, 5);
  const extraMembers = projectMembers.length - visibleMembers.length;

  return (
    <div className="flex h-full flex-col">
      {/* ── Header ─────────────────────────────────────────── */}
      <div className="border-b px-6 pt-5 pb-0 space-y-3">

        {/* Row 1: status badge + settings */}
        <div className="flex items-center justify-between gap-4">
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
              status.className
            )}
          >
            <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-current" />
            {status.label}
          </span>

          {settingsHref && (
            <Link href={settingsHref}>
              <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground">
                <Settings className="h-4 w-4" />
                Settings
              </Button>
            </Link>
          )}
        </div>

        {/* Row 2: project name + description */}
        <div className="space-y-1">
          <h1 className="text-2xl font-bold leading-tight">{projectName}</h1>
          {projectDescription && (
            <p className="text-sm text-muted-foreground">{projectDescription}</p>
          )}
        </div>

        {/* Row 3: member avatars */}
        {projectMembers.length > 0 && (
          <div className="flex items-center gap-2">
            <div className="flex -space-x-2">
              {visibleMembers.map((m) => (
                <UserAvatar
                  key={m.id}
                  name={m.name}
                  image={m.image}
                  className="h-6 w-6 ring-2 ring-background text-[10px]"
                />
              ))}
              {extraMembers > 0 && (
                <div className="h-6 w-6 rounded-full ring-2 ring-background bg-muted flex items-center justify-center text-[10px] font-medium text-muted-foreground">
                  +{extraMembers}
                </div>
              )}
            </div>
            <span className="text-xs text-muted-foreground">
              {projectMembers.length} member{projectMembers.length !== 1 ? "s" : ""}
            </span>
          </div>
        )}

        {/* Row 4: tab nav */}
        <div className="flex items-center gap-0.5 pt-1 overflow-x-auto">
          {(
            [
              { id: "boards",       label: "Board",          Icon: Kanban     },
              { id: "clientDetails",label: "Client Details", Icon: User       },
              { id: "checklist",    label: "Checklist",      Icon: ListChecks },
              { id: "credentials",  label: "Credentials",    Icon: KeyRound   },
              { id: "seoResearch",  label: "SEO & Research", Icon: Search     },
              { id: "contentGmb",   label: "Content & GMB",  Icon: FileText   },
              { id: "activity",     label: "Activity",       Icon: Activity   },
            ] as { id: Tab; label: string; Icon: React.ElementType }[]
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={cn(
                "relative inline-flex items-center gap-2 px-3 pb-3 pt-1 text-sm font-medium transition-colors whitespace-nowrap flex-shrink-0",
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
      </div>

      {/* ── Content ─────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto">
        {tab === "boards" && (
          <SubprojectList
            projectId={projectId}
            subprojects={subprojects}
            departments={departments}
            projectMembers={projectMembers}
            canManage={canManage}
          />
        )}
        {tab === "clientDetails" && (
          <ProjectOverview projectId={projectId} initialOverview={overview} group="clientDetails" canManage={canManage} />
        )}
        {tab === "checklist" && (
          <ProjectOverview projectId={projectId} initialOverview={overview} group="checklist" canManage={canManage} />
        )}
        {tab === "credentials" && (
          <ProjectOverview projectId={projectId} initialOverview={overview} group="credentials" canManage={canManage} />
        )}
        {tab === "seoResearch" && (
          <ProjectOverview projectId={projectId} initialOverview={overview} group="seoResearch" canManage={canManage} />
        )}
        {tab === "contentGmb" && (
          <ProjectOverview projectId={projectId} initialOverview={overview} group="contentGmb" canManage={canManage} />
        )}
        {tab === "activity" && (
          <ActivityFeed entries={initialActivity} projectId={projectId} />
        )}
      </div>
    </div>
  );
}
