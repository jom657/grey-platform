import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getSubprojectsForProject } from "@/actions/subprojects";
import { getProjectOverview } from "@/actions/overview";
import { getProjectActivity } from "@/actions/activity";
import { getProjectMessages, getChatUnreadCount } from "@/actions/chat";
import {
  getProjectAiTabData,
  getProjectUsageStats,
  listProjectConversations,
} from "@/actions/agents/project-invocation";
import { getOnboardingSummary, getClientPlan } from "@/actions/onboarding";
import { resolveMagnetClient } from "@/lib/magnet/mapping";
import { ProjectPageTabs } from "@/components/project/project-page-tabs";
import { FloatingChat } from "@/components/chat/floating-chat";

interface ProjectPageProps {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ taskId?: string }>;
}

export default async function ProjectPage({ params, searchParams }: ProjectPageProps) {
  const { projectId } = await params;
  const { taskId } = await searchParams;
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  // Deep-link compat: legacy Discord notifications used /projects/<id>?taskId=<t>
  // without the subprojectId. Resolve the task's subproject server-side and
  // redirect to the canonical deep-link path so the modal auto-opens.
  if (taskId) {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true, subprojectId: true },
    });
    if (task && task.projectId === projectId) {
      redirect(`/projects/${projectId}/${task.subprojectId}?taskId=${taskId}`);
    }
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: {
        select: { id: true, name: true, email: true, image: true },
      },
      members: {
        select: { id: true, name: true, email: true, image: true },
      },
      clientUsers: {
        select: { id: true, name: true, email: true, image: true },
      },
      departments: {
        select: { id: true, name: true },
      },
      // CRM link — drives whether the Messages + Calendar tabs appear.
      // Selecting just the locationId + name keeps the encrypted token
      // fields server-side.
      ghlLocation: { select: { locationId: true, name: true } },
      // Cancelled-client lockdown: a linked client that's ARCHIVED pauses the
      // project (client access blocked, team warning banner).
      clientAccount: { select: { status: true, businessName: true } },
    },
  });

  if (!project) {
    notFound();
  }

  // Check access
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isAdmin = currentUser?.role === "ADMIN";
  const isManager = currentUser?.role === "MANAGER";
  const isClient = currentUser?.role === "CLIENT";
  const isOwner = project.ownerId === session.user.id;
  const isLinkedClient = project.clientUsers.some((c) => c.id === session.user.id);

  // Team roles (ADMIN/MANAGER/MEMBER) can open any project. CLIENT users can
  // only open the projects they're explicitly linked to.
  if (isClient && !isLinkedClient) {
    notFound();
  }

  // Cancelled-client lockdown. A linked client that's ARCHIVED pauses the project.
  const clientCancelled = project.clientAccount?.status === "ARCHIVED";

  // CLIENT users of a cancelled client lose access — show a paused notice
  // instead of the project (reversible: re-activate the client to restore).
  if (isClient && clientCancelled) {
    return (
      <div className="flex h-full min-h-[60vh] items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-border/60 bg-card p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/12 ring-1 ring-inset ring-rose-500/25">
            <span className="text-2xl">⏸️</span>
          </div>
          <h1 className="text-lg font-semibold tracking-tight">Your account is paused</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Access to this workspace is currently paused. Please reach out to your account
            manager if you think this is a mistake or to reactivate your account.
          </p>
        </div>
      </div>
    );
  }

  const canManage = isAdmin || isManager || isOwner;

  const [subprojects, overview, initialActivity, initialMessages, chatUnreadCount] = await Promise.all([
    getSubprojectsForProject(projectId),
    getProjectOverview(projectId),
    getProjectActivity(projectId),
    getProjectMessages(projectId),
    getChatUnreadCount(projectId),
  ]);

  // AI tab data — best-effort. If no client is linked, or the user lacks
  // access, we pass null and the AI tab renders an empty state.
  let aiTabData: Awaited<ReturnType<typeof getProjectAiTabData>> | null = null;
  let aiUsage: Awaited<ReturnType<typeof getProjectUsageStats>> | null = null;
  let aiConversations: Awaited<ReturnType<typeof listProjectConversations>> = [];
  try {
    [aiTabData, aiUsage, aiConversations] = await Promise.all([
      getProjectAiTabData(projectId),
      getProjectUsageStats(projectId),
      listProjectConversations(projectId),
    ]);
  } catch {
    // No linked client or auth error — AI tab will show empty state.
  }

  // Combine owner + members + linked CLIENT users as selectable assignees (deduplicated).
  const allMemberMap = new Map<string, { id: string; name: string | null; email: string; image: string | null }>();
  allMemberMap.set(project.owner.id, project.owner);
  for (const m of project.members) allMemberMap.set(m.id, m);
  for (const c of project.clientUsers) allMemberMap.set(c.id, c);
  const projectMembers = Array.from(allMemberMap.values());

  // Onboarding summary drives the CLIENT-only "Finish setup" pill in the header.
  const setup = isLinkedClient ? await getOnboardingSummary(projectId) : null;
  // Purchased services — rendered as colour-coded pills beside the project name.
  const services = (await getClientPlan(projectId)) ?? [];

  // LSA tab visibility — best-effort. The header "Analytics" button only
  // needs the raw stored magnetClientId, but the LSA tab needs the actual
  // resolved magnet client row to check lsa_customer_id, so we resolve here.
  // Only resolve when the project already has an explicit magnetClientId —
  // resolveMagnetClient() falls through to a fuzzy magnet-DB lookup (and can
  // silently persist an auto-link) when it's null, which we don't want firing
  // on every load of every unlinked project.
  // Never blocks the page (magnet DB down/unconfigured just hides the tab).
  let lsaLinked = false;
  if (project.magnetClientId != null) {
    try {
      const magnet = await resolveMagnetClient({
        id: project.id,
        name: project.name,
        magnetClientId: project.magnetClientId,
      });
      lsaLinked = !!(magnet.linked && magnet.magnetClient.lsa_customer_id?.trim());
    } catch {
      // Magnet DB unconfigured or unreachable — LSA tab stays hidden.
    }
  }

  return (
    // The tab content below is the page's only scroll area; overflow-hidden
    // keeps <main> from adding a second scrollbar around it.
    <div className="flex h-full flex-col overflow-hidden">
      <ProjectPageTabs
        projectId={projectId}
        projectName={project.name}
        projectDescription={project.description}
        projectStatus={project.status}
        settingsHref={isOwner || isAdmin ? `/projects/${projectId}/settings` : null}
        subprojects={subprojects}
        departments={project.departments}
        projectMembers={projectMembers}
        canManage={canManage}
        magnetClientId={project.magnetClientId}
        lsaLinked={lsaLinked}
        overview={overview}
        initialActivity={initialActivity}
        aiTabData={aiTabData}
        aiUsage={aiUsage}
        aiConversations={aiConversations}
        currentUserRole={currentUser?.role ?? null}
        ghlLocationId={project.ghlLocation?.locationId ?? null}
        ghlLocationName={project.ghlLocation?.name ?? null}
        isClientUser={isLinkedClient}
        blogEnabled={!!project.clientAccountId}
        setup={setup}
        services={services}
        clientCancelled={clientCancelled}
        clientName={project.clientAccount?.businessName ?? null}
      />
      <FloatingChat
        projectId={projectId}
        projectMembers={projectMembers}
        initialMessages={initialMessages}
        initialUnreadCount={chatUnreadCount}
        currentUserId={session.user.id}
        currentUserRole={currentUser?.role}
        hasDriveFolder={!!project.googleDriveFolderId}
      />
    </div>
  );
}
