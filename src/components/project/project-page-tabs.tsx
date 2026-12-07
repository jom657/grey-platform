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
import { ProjectLsaTab } from "./project-lsa/ProjectLsaTab";
import { ProjectBlogTab } from "./project-blog/ProjectBlogTab";
import { resolveTabParam } from "@/lib/project-tabs";
import { ClientRequestForm } from "./project-requests/ClientRequestForm";
import { ApprovalsTab } from "./project-approvals/ApprovalsTab";
import { ProjectFormsTab } from "./project-forms-tab";
import { ProjectAnalyticsSummaryTab } from "./project-analytics/ProjectAnalyticsSummaryTab";
import { SubprojectType } from "@/types";
import type { FullOverview } from "@/actions/overview";
import type { ActivityEntry } from "@/actions/activity";
import type {
  getProjectAiTabData,
  getProjectUsageStats,
  listProjectConversations,
} from "@/actions/agents/project-invocation";
import { cn } from "@/lib/utils";
import type { OnboardingCounts, ServicePlanItem } from "@/actions/onboarding";
import { Kanban, Settings, Activity, KeyRound, User, Sparkles, BarChart3, MessageSquare, Inbox, CheckCircle2, ListChecks, ClipboardList, Megaphone, Newspaper } from "lucide-react";

type ProjectMember = { id: string; name: string | null; email: string; image: string | null };
type Tab = "boards" | "forms" | "clientDetails" | "checklist" | "credentials" | "contentGmb" | "activity" | "ai" | "crm" | "approvals" | "lsa" | "content" | "analytics";

export type AiTabData = Awaited<ReturnType<typeof getProjectAiTabData>>;
export type AiUsageStats = Awaited<ReturnType<typeof getProjectUsageStats>>;
export type AiConversations = Awaited<ReturnType<typeof listProjectConversations>>;

// Service pills beside the project name are colour-coded by billing health —
// green = paying/paid, amber = awaiting payment, red = cancelled. The exact
// status + cadence surface on hover via the title tooltip.
const SERVICE_PILL: Record<string, string> = {
  ACTIVE:   "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  PAID:     "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  PENDING:  "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
  CANCELED: "bg-red-500/12 text-red-600 dark:text-red-400 ring-red-500/25",
};
const SERVICE_STATUS_LABEL: Record<string, string> = {
  ACTIVE:   "Active",
  PAID:     "Paid",
  PENDING:  "Pending payment",
  CANCELED: "Cancelled",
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
  /** The project's client (ClientAccount id) for analytics. When set, the
   *  header "Analytics" button deep-links to `/analytics?clientId=<id>`;
   *  when null the button renders disabled (no client linked). */
  analyticsClientId: string | null;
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
  /** True when the project's resolved magnet client has a non-empty
   *  lsa_customer_id. When set, the "LSA" tab becomes visible. */
  lsaLinked: boolean;
  /** True when the viewer is in Project.clientUsers — drives the "New request"
   *  CTA in the project header. CLIENT users submit tickets directly into the
   *  auto-created "Client Requests" subproject which now lives inside the
   *  regular Board tab. */
  isClientUser: boolean;
  /** True when the project is linked to a client (ClientAccount): shows the
   *  "Content" tab (blog tracker + placements; read-only for CLIENT users). */
  blogEnabled: boolean;
  /** CLIENT onboarding tallies — drives the "Finish setup" header pill. Null
   *  for team viewers (no onboarding to finish on their behalf). */
  setup: OnboardingCounts | null;
  /** Purchased services — rendered as colour-coded pills beside the title. */
  services: ServicePlanItem[];
  /** Cancelled-client lockdown — true when the linked client is ARCHIVED.
   *  Shows the team a warning banner + a "Cancelled" badge. */
  clientCancelled?: boolean;
  clientName?: string | null;
}

export function ProjectPageTabs({
  projectId,
  projectName,
  projectDescription,
  settingsHref,
  subprojects,
  departments,
  projectMembers,
  canManage,
  analyticsClientId,
  overview,
  initialActivity,
  aiTabData,
  aiUsage,
  aiConversations,
  currentUserRole,
  ghlLocationId,
  ghlLocationName,
  lsaLinked,
  isClientUser,
  blogEnabled,
  clientCancelled = false,
  clientName = null,
  setup,
  services,
}: ProjectPageTabsProps) {
  // Honor a `?tab=` deep-link from the sidebar / external nav. Validated
  // against the known Tab union so an arbitrary query value can't crash
  // the renderer.
  const searchParams = useSearchParams();
  const validTabs: readonly Tab[] = [
    "boards",
    "forms",
    "clientDetails",
    "checklist",
    "credentials",
    "contentGmb",
    "activity",
    "ai",
    "crm",
    "approvals",
    "lsa",
    "content",
    "analytics",
  ];
  const initialTab = resolveTabParam<Tab>(searchParams.get("tab"), validTabs, "boards");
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
    if (raw) {
      const next = resolveTabParam<Tab | "">(raw, validTabs, "");
      if (next) setTab(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const visibleMembers = projectMembers.slice(0, 4);
  const extraMembers = projectMembers.length - visibleMembers.length;
  const needsSetup = isClientUser && !!setup && setup.completed < setup.total;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Cancelled-client lockdown warning — visible to the whole team. */}
      {clientCancelled && (
        <div className="flex items-start gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-[13px] leading-snug text-rose-700 md:px-6 dark:text-rose-300">
          <span aria-hidden className="mt-0.5">⚠️</span>
          <span>
            <span className="font-semibold">
              {clientName ? `${clientName} is cancelled.` : "This client is cancelled."}
            </span>{" "}
            Work is paused (automations, agents, emails) and the client&apos;s portal access is
            disabled. Reactivate the client in Client Management to resume.
          </span>
        </div>
      )}
      {/* ── Header ───────────────────────────────────────────
          Generous top padding now that the navbar is gone — the
          page no longer butts against a 56px chrome bar above, so
          the title needs its own breathing room from the viewport
          edge. */}
      <div className="border-b px-3 pt-5 pb-1 md:px-6 md:pt-6">

        {/* Row 1: title + service pills (left) | members + actions (right).
            The pills replace the old project-status badge — colour = billing
            health (green paid/active · amber pending · red cancelled), with the
            exact status + cadence on hover. */}
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold leading-tight md:text-2xl truncate">{projectName}</h1>
              {clientCancelled && (
                <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-rose-500/15 text-rose-600 ring-1 ring-inset ring-rose-500/30 dark:text-rose-400">
                  Cancelled
                </span>
              )}
              {services.map((s) => (
                <span
                  key={`${s.code}::${s.packageKey ?? ""}`}
                  title={[
                    s.groupLabel,
                    SERVICE_STATUS_LABEL[s.billingStatus] ?? s.billingStatus,
                    s.cadence === "MONTHLY" ? "Monthly" : "One-time",
                    s.priceDisplay,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  className={cn(
                    "inline-flex cursor-default items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
                    SERVICE_PILL[s.billingStatus] ?? SERVICE_PILL.ACTIVE
                  )}
                >
                  {s.label}
                </span>
              ))}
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

          {/* Header actions — one 32px baseline, read left→right as
              info → secondary → primary:
              · member-avatar cluster (one unit, exact count in tooltip)
              · a quiet grouped icon rail for secondary nav (Analytics / Settings)
              · the Finish-setup pill (CLIENT, while setup unfinished)
              · the primary CTA (New request)                                    */}
          <div className="flex items-center gap-2.5 flex-shrink-0">
            {projectMembers.length > 0 && (
              <div
                className="flex -space-x-2"
                title={`${projectMembers.length} member${projectMembers.length === 1 ? "" : "s"}`}
              >
                {visibleMembers.map((m) => (
                  <UserAvatar
                    key={m.id}
                    name={m.name}
                    image={m.image}
                    className="h-7 w-7 ring-2 ring-background text-[10px]"
                  />
                ))}
                {extraMembers > 0 && (
                  <div className="h-7 w-7 rounded-full ring-2 ring-background bg-muted flex items-center justify-center text-[10px] font-medium text-muted-foreground tabular-nums">
                    +{extraMembers}
                  </div>
                )}
              </div>
            )}

            {/* Secondary icon rail — grouped + quiet, separated from the CTA. */}
            <div className="flex items-center rounded-lg border border-border/60 bg-card/40">
              {analyticsClientId != null ? (
                <Link
                  href={`/analytics?clientId=${encodeURIComponent(analyticsClientId)}`}
                  title="Analytics"
                  data-tour="proj-analytics"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                >
                  <BarChart3 className="h-4 w-4" />
                </Link>
              ) : (
                <span
                  title="No analytics linked to this project"
                  data-tour="proj-analytics"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground/40 cursor-not-allowed"
                >
                  <BarChart3 className="h-4 w-4" />
                </span>
              )}
              {settingsHref && (
                <>
                  <span aria-hidden className="h-4 w-px bg-border/60" />
                  <Link
                    href={settingsHref}
                    title="Settings"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                  >
                    <Settings className="h-4 w-4" />
                  </Link>
                </>
              )}
            </div>

            {needsSetup && setup && (
              <Link
                href={`/projects/${projectId}/onboarding`}
                data-tour="proj-finish-setup"
                title={
                  setup.skipped > 0
                    ? `${setup.skipped} step${setup.skipped === 1 ? "" : "s"} still need your answers`
                    : "Finish your project setup"
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 text-[12.5px] font-medium text-amber-600 transition hover:bg-amber-500/15 dark:text-amber-400"
              >
                <ListChecks className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Finish setup</span>
                {setup.skipped > 0 && (
                  <span className="rounded-full bg-amber-500/20 px-1.5 text-[10px] tabular-nums leading-[18px]">
                    {setup.skipped}
                  </span>
                )}
              </Link>
            )}

            {isClientUser && (
              // Primary CTA — the most important action a CLIENT can take on a
              // project. Stays visible across every sub-tab. Submitting creates
              // a task in the Client Requests subproject, visible to everyone
              // inside the regular Board tab.
              <Button
                size="sm"
                onClick={() => setRequestFormOpen(true)}
                data-tour="proj-new-request"
                className="h-8 gap-1.5 shadow-sm"
              >
                <Inbox className="h-4 w-4" />
                <span className="hidden sm:inline">New request</span>
                <span className="sm:hidden">Request</span>
              </Button>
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
              { id: "boards",       label: "Board",          Icon: Kanban        },
              // Clients only see it once analytics is linked; the team sees
              // it always (its empty state links the analytics client).
              ...(analyticsClientId != null || !isClientUser
                ? [{ id: "analytics" as Tab, label: "Analytics", Icon: BarChart3 }]
                : []),
              { id: "clientDetails",label: "Client Details", Icon: User          },
              { id: "forms",        label: "Forms",          Icon: ClipboardList },
              { id: "credentials",  label: "Credentials",    Icon: KeyRound   },
              { id: "ai",           label: "AI",             Icon: Sparkles   },
              { id: "approvals",    label: "Approvals",      Icon: CheckCircle2 },
              ...(ghlLocationId
                ? [{ id: "crm" as Tab, label: "GHL", Icon: MessageSquare }]
                : []),
              ...(lsaLinked
                ? [{ id: "lsa" as Tab, label: "LSA", Icon: Megaphone }]
                : []),
              ...(blogEnabled
                ? [{ id: "content" as Tab, label: "Content", Icon: Newspaper }]
                : []),
              { id: "activity",     label: "Activity",       Icon: Activity   },
            ] as { id: Tab; label: string; Icon: React.ElementType }[]
          ).map(({ id, label, Icon }) => {
            const isActive = tab === id;
            return (
              <button
                key={id}
                data-tour={`proj-tab-${id}`}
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
      {/* `relative` makes this the containing block for absolutely positioned
          descendants (sr-only labels, popovers); without it they are placed
          against <main> and stretch it into a second scrollbar. */}
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {tab === "boards" && (
          <SubprojectList
            projectId={projectId}
            subprojects={subprojects}
            departments={departments}
            projectMembers={projectMembers}
            canManage={canManage}
            hasClient={!!analyticsClientId}
          />
        )}
        {tab === "forms" && (
          <ProjectFormsTab projectId={projectId} canProvision={!isClientUser} />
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
        {tab === "lsa" && lsaLinked && <ProjectLsaTab projectId={projectId} />}
        {tab === "content" && blogEnabled && <ProjectBlogTab projectId={projectId} />}
        {tab === "analytics" && (analyticsClientId != null || !isClientUser) && (
          <ProjectAnalyticsSummaryTab
            projectId={projectId}
            settingsHref={settingsHref}
            isClientUser={isClientUser}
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
