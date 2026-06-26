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

  return (
    <div className="flex h-full flex-col">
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
        overview={overview}
        initialActivity={initialActivity}
        aiTabData={aiTabData}
        aiUsage={aiUsage}
        aiConversations={aiConversations}
        currentUserRole={currentUser?.role ?? null}
        ghlLocationId={project.ghlLocation?.locationId ?? null}
        ghlLocationName={project.ghlLocation?.name ?? null}
        isClientUser={isLinkedClient}
        setup={setup}
        services={services}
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
