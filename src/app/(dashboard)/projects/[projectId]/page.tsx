import { notFound } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getSubprojectsForProject } from "@/actions/subprojects";
import { SubprojectList } from "@/components/project/subproject-list";
import { Button } from "@/components/ui/button";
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
  const isOwner = project.ownerId === session.user.id;
  const isMember = project.members.some((m) => m.id === session.user.id);

  if (!isAdmin && !isOwner && !isMember) {
    notFound();
  }

  const canManage = isAdmin || isManager || isOwner;

  const subprojects = await getSubprojectsForProject(projectId);

  // Combine owner + members as selectable project members (deduplicated)
  const allMemberMap = new Map<string, { id: string; name: string | null; email: string; image: string | null }>();
  allMemberMap.set(project.owner.id, project.owner);
  for (const m of project.members) allMemberMap.set(m.id, m);
  const projectMembers = Array.from(allMemberMap.values());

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

      <div className="flex-1 overflow-y-auto">
        <SubprojectList
          projectId={projectId}
          subprojects={subprojects}
          departments={project.departments}
          projectMembers={projectMembers}
          canManage={canManage}
        />
      </div>
    </div>
  );
}
