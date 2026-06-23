"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SubprojectList } from "./subproject-list";
import { ProjectOverview } from "./project-overview";
import { ActivityFeed } from "@/components/activity/activity-feed";
import { ProjectAiTab } from "./project-ai-tab/ProjectAiTab";
import { ProjectCrmTab } from "./project-crm/ProjectCrmTab";
import { ClientRequestForm } from "./project-requests/ClientRequestForm";
import { ApprovalsTab } from "./project-approvals/ApprovalsTab";
import { SubprojectType } from "@/types";
import type { FullOverview } from "@/actions/overview";
import type { ActivityEntry } from "@/actions/activity";
import type {
  getProjectAiTabData,
  getProjectUsageStats,
  listProjectConversations,
} from "@/actions/agents/project-invocation";
import { cn } from "@/lib/utils";
import { Kanban, Settings, Activity, KeyRound, User, Sparkles, BarChart3, MessageSquare, Inbox, CheckCircle2 } from "lucide-react";

type ProjectMember = { id: string; name: string | null; email: string; image: string | null };
type Tab = "boards" | "clientDetails" | "checklist" | "credentials" | "contentGmb" | "activity" | "ai" | "crm" | "approvals";

export type AiTabData = Awaited<ReturnType<typeof getProjectAiTabData>>;
export type AiUsageStats = Awaited<ReturnType<typeof getProjectUsageStats>>;
export type AiConversations = Awaited<ReturnType<typeof listProjectConversations>>;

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
  /** Authoritative analytics link — `Project.magnetClientId`. When set, the
   *  header "Analytics" button deep-links to `/analytics?clientId=<id>`;
   *  when null the button renders disabled (no analytics linked). */
  magnetClientId: number | null;
  overview: FullOverview | null;
  initialActivity: ActivityEntry[];
  aiTabData: AiTabData | null;
  aiUsage: AiUsageStats | null;
  aiConversations: AiConversations;
  currentUserRole: string | null;
  /** HighLevel sub-account ID this project is linked to, or null when
   *  no CRM linkage exists. When set, the "CRM" tab becomes visible. */
  ghlLocationId: string | null;
  /** Display name for the linked sub-account — falls back to the locationId
   *  if HighLevel didn't return a name at install time. */
  ghlLocationName: string | null;
  /** True when the viewer is in Project.clientUsers — drives the "New request"
   *  CTA in the project header. CLIENT users submit tickets directly into the
   *  auto-created "Client Requests" subproject which now lives inside the
   *  regular Board tab. */
  isClientUser: boolean;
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
  magnetClientId,
  overview,
  initialActivity,
  aiTabData,
  aiUsage,
  aiConversations,
  currentUserRole,
  ghlLocationId,
  ghlLocationName,
  isClientUser,
}: ProjectPageTabsProps) {
  // Honor a `?tab=` deep-link from the sidebar / external nav. Validated
  // against the known Tab union so an arbitrary query value can't crash
  // the renderer.
  const searchParams = useSearchParams();
  const validTabs: readonly Tab[] = [
    "boards",
    "clientDetails",
    "checklist",
    "credentials",
    "contentGmb",
    "activity",
    "ai",
    "crm",
    "approvals",
  ];
  const initialTab = ((): Tab => {
    const raw = searchParams.get("tab");
    return raw && (validTabs as readonly string[]).includes(raw)
      ? (raw as Tab)
      : "boards";
  })();
  const [tab, setTab] = useState<Tab>(initialTab);

  // Drives the client request submission modal. The "New request" header
  // button opens it for CLIENT users; new tickets land directly in the
  // auto-created "Client Requests" subproject which is now visible inside
  // the regular Board tab.
  const [requestFormOpen, setRequestFormOpen] = useState(false);

  // Keep the tab in sync if the URL changes (e.g. sidebar link click while
  // already on a project page) — without this, the second click does
  // nothing because the component is already mounted.
  useEffect(() => {
    const raw = searchParams.get("tab");
    if (raw && (validTabs as readonly string[]).includes(raw)) {
      setTab(raw as Tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const status = STATUS_MAP[projectStatus] ?? STATUS_MAP.IN_PROGRESS;
  const visibleMembers = projectMembers.slice(0, 5);
  const extraMembers = projectMembers.length - visibleMembers.length;

  return (
    <div className="flex h-full flex-col">
      {/* ── Header ───────────────────────────────────────────
          Generous top padding now that the navbar is gone — the
          page no longer butts against a 56px chrome bar above, so
          the title needs its own breathing room from the viewport
          edge. */}
      <div className="border-b px-3 pt-5 pb-1 md:px-6 md:pt-6">

        {/* Row 1: title + status pill (left) | members + actions (right) */}
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold leading-tight md:text-2xl truncate">{projectName}</h1>
              <span
                className={cn(
                  "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                  status.className
                )}
              >
                <span className="mr-1 h-1.5 w-1.5 rounded-full bg-current" />
                {status.label}
              </span>
            </div>
            {projectDescription && (
              // Clamp to two lines so a long intro doesn't eat the header;
              // the full text surfaces on hover via the native title tooltip.
              <p
                title={projectDescription}
                className="text-sm text-muted-foreground mt-1 leading-snug md:text-[14px] max-w-[80ch] line-clamp-2 cursor-help"
              >
                {projectDescription}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {/* Analytics deep-link — sits beside the assigned-user avatars.
                Replaces the old "Analytics" sub-tab: instead of an inline
                panel, it jumps to the main dashboard pre-filtered to this
                project's linked magnet client. Disabled (non-clickable) when
                no analytics client is linked to the project. */}
            {magnetClientId != null ? (
              <Link href={`/analytics?clientId=${magnetClientId}`}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 text-muted-foreground hover:text-foreground"
                >
                  <BarChart3 className="h-4 w-4" />
                  <span className="hidden sm:inline">Analytics</span>
                </Button>
              </Link>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled
                title="No analytics linked to this project"
                className="h-8 gap-1.5 text-muted-foreground/50 cursor-not-allowed"
              >
                <BarChart3 className="h-4 w-4" />
                <span className="hidden sm:inline">Analytics</span>
              </Button>
            )}
            {projectMembers.length > 0 && (
              <div className="flex items-center gap-1.5 mr-1">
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
                <span className="text-xs text-muted-foreground tabular-nums">{projectMembers.length}</span>
              </div>
            )}
            {isClientUser && (
              // Primary CTA — the most important action a CLIENT can take on
              // a project. Sits above the tab strip and stays visible across
              // every sub-tab, so they never have to hunt for it. Submitting
              // creates a task in the Client Requests subproject which is
              // visible to everyone (including the client) inside the
              // regular Board tab.
              <Button
                size="sm"
                onClick={() => setRequestFormOpen(true)}
                className="h-8 gap-1.5 shadow-sm"
              >
                <Inbox className="h-4 w-4" />
                <span className="hidden sm:inline">New request</span>
                <span className="sm:hidden">Request</span>
              </Button>
            )}
            {settingsHref && (
              <Link href={settingsHref}>
                <Button variant="ghost" size="sm" className="h-8 gap-1.5 text-muted-foreground hover:text-foreground">
                  <Settings className="h-4 w-4" />
                  <span className="hidden sm:inline">Settings</span>
                </Button>
              </Link>
            )}
          </div>
        </div>

        {/* Row 2: tab nav. Bumped top margin a bit so the strip has
            breathing room from the title block, especially when the
            description wraps to multiple lines.
            CRM appears only when the project is linked to a HighLevel
            sub-account (Project.ghlLocationId). The tab hosts a
            sub-nav of Messages + Calendar so we keep the top-level
            count of tabs tame. */}
        <div className="flex items-center gap-1 mt-4 overflow-x-auto">
          {(
            [
              { id: "boards",       label: "Board",          Icon: Kanban     },
              { id: "clientDetails",label: "Client Details", Icon: User       },
              { id: "credentials",  label: "Credentials",    Icon: KeyRound   },
              { id: "activity",     label: "Activity",       Icon: Activity   },
              { id: "ai",           label: "AI",             Icon: Sparkles   },
              { id: "approvals",    label: "Approvals",      Icon: CheckCircle2 },
              ...(ghlLocationId
                ? [{ id: "crm" as Tab, label: "GHL", Icon: MessageSquare }]
                : []),
            ] as { id: Tab; label: string; Icon: React.ElementType }[]
          ).map(({ id, label, Icon }) => {
            const isActive = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 px-3 py-1.5 mb-1 rounded-md text-sm font-medium whitespace-nowrap flex-shrink-0 transition-all",
                  "after:absolute after:left-2 after:right-2 after:-bottom-1 after:h-0.5 after:rounded-full after:transition-all",
                  isActive
                    ? "bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 after:bg-primary"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60 after:bg-transparent"
                )}
              >
                <Icon className={cn("h-4 w-4 transition-colors", isActive ? "text-primary" : "")} />
                {label}
              </button>
            );
          })}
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
        {tab === "credentials" && (
          <ProjectOverview projectId={projectId} initialOverview={overview} group="credentials" canManage={canManage} />
        )}
        {tab === "activity" && (
          <ActivityFeed entries={initialActivity} projectId={projectId} />
        )}
        {tab === "ai" && (
          <ProjectAiTab
            projectId={projectId}
            data={aiTabData}
            usage={aiUsage}
            currentUserRole={currentUserRole}
          />
        )}
        {tab === "crm" && ghlLocationId && (
          <ProjectCrmTab
            projectId={projectId}
            locationId={ghlLocationId}
            locationName={ghlLocationName}
            canManage={canManage}
          />
        )}
        {tab === "approvals" && (
          <ApprovalsTab
            projectId={projectId}
            projectMembers={projectMembers}
            canManage={canManage}
          />
        )}
      </div>

      {/* Submission modal — only mounted for CLIENT users. Lives at the
          project-page root so the header CTA can open it regardless of
          which tab is active. On submit, the new task lands in the
          auto-created "Client Requests" subproject visible inside the
          regular Board tab. */}
      {isClientUser && (
        <ClientRequestForm
          projectId={projectId}
          open={requestFormOpen}
          onOpenChange={setRequestFormOpen}
          onSubmitted={() => {
            // No local list to update anymore — the Board tab re-reads on
            // navigation, and the toast inside the form is sufficient
            // immediate feedback.
          }}
        />
      )}
    </div>
  );
}
