import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { CreateProjectModal } from "@/components/project/create-project-modal";
import { ProjectsTable } from "@/components/project/projects-table";

export default async function ProjectsPage() {
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  const canManage =
    currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER";
  const isAdmin = currentUser?.role === "ADMIN";

  const projects = await prisma.project.findMany({
    where: isAdmin
      ? {}
      : {
          OR: [
            { ownerId: session.user.id },
            { members: { some: { id: session.user.id } } },
          ],
        },
    select: {
      id: true,
      name: true,
      description: true,
      status: true,
      endedAt: true,
      createdAt: true,
      updatedAt: true,
      owner: { select: { name: true } },
      departments: { select: { name: true } },
      members: { select: { id: true, name: true, image: true } },
      columns: {
        select: {
          name: true,
          _count: { select: { tasks: true } },
        },
      },
      _count: { select: { tasks: true, members: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-3xl font-bold">Projects</h1>
        {canManage && <CreateProjectModal />}
      </div>

      <ProjectsTable projects={projects} canManage={canManage} />
    </div>
  );
}
