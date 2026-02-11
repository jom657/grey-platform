import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { CreateProjectModal } from "@/components/project/create-project-modal";
import { ProjectCard } from "@/components/project/project-card";

export default async function ProjectsPage() {
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  // Get current user's role to check permissions
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  const canCreateProject = currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER";
  const isAdmin = currentUser?.role === "ADMIN";

  // Admins can see all projects, others only see projects they own or are members of
  const projects = await prisma.project.findMany({
    where: isAdmin
      ? {} // Admins see all projects
      : {
          OR: [
            { ownerId: session.user.id },
            { members: { some: { id: session.user.id } } },
          ],
        },
    include: {
      owner: {
        select: { name: true },
      },
      _count: {
        select: { tasks: true, members: true },
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  return (
    <div className="p-6">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Projects</h1>
          <p className="text-muted-foreground">
            Manage and organize your projects
          </p>
        </div>
        {canCreateProject && <CreateProjectModal />}
      </div>

      {projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed p-12">
          <h3 className="text-lg font-semibold">No projects yet</h3>
          <p className="mb-4 text-muted-foreground">
            {canCreateProject
              ? "Create your first project to get started"
              : "You haven't been assigned to any projects yet"}
          </p>
          {canCreateProject && <CreateProjectModal />}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <ProjectCard key={project.id} project={project} />
          ))}
        </div>
      )}
    </div>
  );
}
