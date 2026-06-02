import { notFound } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getSubproject } from "@/actions/subprojects";
import { getSubprojectActivity } from "@/actions/activity";
import { getProjectOverview } from "@/actions/overview";
import { getProjectMessages, getChatUnreadCount } from "@/actions/chat";
import { SubprojectBoardTabs } from "@/components/board/subproject-board-tabs";
import { Button } from "@/components/ui/button";
import { ApplyTemplateDialog } from "@/components/template/apply-template-dialog";
import { FloatingChat } from "@/components/chat/floating-chat";
import { ChevronRight, Settings } from "lucide-react";

interface SubprojectBoardPageProps {
  params: Promise<{ projectId: string; subprojectId: string }>;
}

export default async function SubprojectBoardPage({ params }: SubprojectBoardPageProps) {
  const { projectId, subprojectId } = await params;
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  const [subproject, activityEntries, overview, initialMessages, chatUnreadCount] = await Promise.all([
    getSubproject(subprojectId),
    getSubprojectActivity(projectId, subprojectId),
    getProjectOverview(projectId),
    getProjectMessages(projectId),
    getChatUnreadCount(projectId),
  ]);

  if (!subproject || subproject.projectId !== projectId) {
    notFound();
  }

  const project = subproject.project;

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isAdmin = currentUser?.role === "ADMIN";
  const isManager = currentUser?.role === "MANAGER";
  const isClient = currentUser?.role === "CLIENT";
  const isOwner = project.ownerId === session.user.id;
  const canManage = isAdmin || isManager || isOwner;
  // CLIENT users never mutate the board. UI hides edit affordances; server
  // actions already reject CLIENT mutations.
  const readOnly = isClient;

  // Deduplicate: owner might also be in members list. Also fold in linked
  // CLIENT users so they're selectable as task assignees on this project.
  const seen = new Set<string>();
  const allMembers = [
    project.owner,
    ...project.members,
    ...project.clientUsers,
  ].filter((u) => {
    if (seen.has(u.id)) return false;
    seen.add(u.id);
    return true;
  });

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-2 border-b px-3 py-3 md:flex-row md:items-center md:justify-between md:px-6 md:py-4">
        <div>
          {/* Breadcrumb */}
          <div className="flex items-center gap-1 text-sm text-muted-foreground mb-1 flex-wrap">
            <Link href="/projects" className="hover:text-foreground transition-colors">
              Projects
            </Link>
            <ChevronRight className="h-3.5 w-3.5" />
            <Link
              href={`/projects/${projectId}`}
              className="hover:text-foreground transition-colors"
            >
              {project.name}
            </Link>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="text-foreground font-medium">{subproject.name}</span>
          </div>
          <h1 className="text-xl font-bold md:text-2xl">{subproject.name}</h1>
          {subproject.description && (
            <p className="text-muted-foreground text-sm">{subproject.description}</p>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {(isOwner || isAdmin || isManager) && (
            <ApplyTemplateDialog projectId={projectId} subprojectId={subprojectId} />
          )}
          {(isOwner || isAdmin) && (
            <Link href={`/projects/${projectId}/settings`}>
              <Button variant="outline" size="sm">
                <Settings className="mr-2 h-4 w-4" />
                Settings
              </Button>
            </Link>
          )}
        </div>
      </div>

      <SubprojectBoardTabs
        initialColumns={subproject.columns}
        projectId={projectId}
        subprojectId={subprojectId}
        projectMembers={allMembers}
        projectDepartments={project.departments}
        activityEntries={activityEntries}
        overview={overview}
        canManage={canManage}
        readOnly={readOnly}
        currentUserRole={currentUser?.role}
      />
      <FloatingChat
        projectId={projectId}
        projectMembers={allMembers}
        initialMessages={initialMessages}
        initialUnreadCount={chatUnreadCount}
        currentUserId={session.user.id}
        currentUserRole={currentUser?.role}
        hasDriveFolder={!!project.googleDriveFolderId}
      />
    </div>
  );
}
