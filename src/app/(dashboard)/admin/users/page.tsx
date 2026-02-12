import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { UserManagement } from "@/components/admin/user-management";

export default async function AdminUsersPage() {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  // Check if user is admin
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN") {
    redirect("/dashboard");
  }

  // Fetch all users with their project memberships and department
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      role: true,
      isActive: true,
      departmentId: true,
      department: {
        select: { id: true, name: true },
      },
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          ownedProjects: true,
          projects: true,
          tasks: true,
        },
      },
      projects: {
        select: {
          id: true,
          name: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // Fetch all projects for assignment
  const projects = await prisma.project.findMany({
    select: {
      id: true,
      name: true,
    },
    orderBy: { name: "asc" },
  });

  // Fetch all departments for assignment
  const departments = await prisma.department.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  return (
    <UserManagement
      users={users}
      projects={projects}
      departments={departments}
      currentUserId={session.user.id}
    />
  );
}
