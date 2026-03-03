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
  const isOwner = project.ownerId === session.user.id;
  const canManage = isAdmin || isManager || isOwner;

  // Deduplicate: owner might also be in members list
  const allMembers = [
    project.owner,
    ...project.members.filter((m) => m.id !== project.owner.id),
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div>
          {/* Breadcrumb */}
          <div className="flex items-center gap-1 text-sm text-muted-foreground mb-1">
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
          <h1 className="text-2xl font-bold">{subproject.name}</h1>
          {subproject.description && (
            <p className="text-muted-foreground">{subproject.description}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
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
