import { notFound } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { ProjectBoardView } from "@/components/board/project-board-view";
import { TaskModal } from "@/components/task/task-modal";
import { Button } from "@/components/ui/button";
import { ApplyTemplateDialog } from "@/components/template/apply-template-dialog";
import { Settings } from "lucide-react";

interface ProjectPageProps {
  params: Promise<{ projectId: string }>;
}

export default async function ProjectPage({ params }: ProjectPageProps) {
  const { projectId } = await params;
  const session = await auth();

  if (!session?.user) {
    return null;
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
      departments: {
        select: { id: true, name: true },
      },
      columns: {
        orderBy: { position: "asc" },
        include: {
          tasks: {
            orderBy: { position: "asc" },
            include: {
              assignees: {
                select: { id: true, name: true, email: true, image: true },
              },
              departments: {
                select: { id: true, name: true },
              },
              creator: {
                select: { id: true, name: true, email: true, image: true },
              },
              subtasks: {
                orderBy: { position: "asc" },
                include: {
                  links: { orderBy: { position: "asc" } },
                },
              },
              comments: {
                include: {
                  author: {
                    select: { id: true, name: true, email: true, image: true },
                  },
                },
                orderBy: { createdAt: "desc" },
              },
              _count: {
                select: { attachments: true },
              },
            },
          },
        },
      },
    },
  });

  if (!project) {
    notFound();
  }

  // Check if user is admin
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isAdmin = currentUser?.role === "ADMIN";
  const isManager = currentUser?.role === "MANAGER";

  const isOwner = project.ownerId === session.user.id;
  const isMember = project.members.some((m) => m.id === session.user.id);

  // Admins can access any project
  if (!isAdmin && !isOwner && !isMember) {
    notFound();
  }

  // Deduplicate: owner might also be in members list
  const allMembers = [
    project.owner,
    ...project.members.filter((m) => m.id !== project.owner.id),
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div>
          <h1 className="text-2xl font-bold">{project.name}</h1>
          {project.description && (
            <p className="text-muted-foreground">{project.description}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {(isOwner || isAdmin || isManager) && (
            <ApplyTemplateDialog projectId={projectId} />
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

      <ProjectBoardView
        initialColumns={project.columns}
        projectId={projectId}
        projectMembers={allMembers}
        projectDepartments={project.departments}
      />

      <TaskModal projectMembers={allMembers} projectDepartments={project.departments} projectId={projectId} />
    </div>
  );
}
