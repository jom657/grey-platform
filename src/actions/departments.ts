"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/notifications/email-queue";

export interface DepartmentState {
  error?: string;
  success?: boolean;
}

async function requireAdmin() {
  const session = await auth();
  if (!session?.user) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return user?.role === "ADMIN" ? session.user : null;
}

export async function getDepartments() {
  const session = await auth();
  if (!session?.user) return [];

  return prisma.department.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: { select: { users: true } },
    },
  });
}

export async function createDepartment(
  name: string,
  description?: string
): Promise<DepartmentState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "Only Admins can manage departments" };

  if (!name || name.trim().length === 0) {
    return { error: "Department name is required" };
  }

  try {
    await prisma.department.create({
      data: { name: name.trim(), description: description?.trim() || null },
    });

    revalidatePath("/admin/departments");
    return { success: true };
  } catch (e: unknown) {
    if ((e as { code?: string }).code === "P2002") {
      return { error: "A department with this name already exists" };
    }
    return { error: "Failed to create department" };
  }
}

export async function updateDepartment(
  id: string,
  name: string,
  description?: string
): Promise<DepartmentState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "Only Admins can manage departments" };

  if (!name || name.trim().length === 0) {
    return { error: "Department name is required" };
  }

  try {
    await prisma.department.update({
      where: { id },
      data: { name: name.trim(), description: description?.trim() || null },
    });

    revalidatePath("/admin/departments");
    return { success: true };
  } catch (e: unknown) {
    if ((e as { code?: string }).code === "P2002") {
      return { error: "A department with this name already exists" };
    }
    return { error: "Failed to update department" };
  }
}

export async function deleteDepartment(id: string): Promise<DepartmentState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "Only Admins can manage departments" };

  try {
    const dept = await prisma.department.findUnique({
      where: { id },
      include: { _count: { select: { users: true } } },
    });

    if (!dept) return { error: "Department not found" };
    if (dept._count.users > 0) {
      return {
        error: `Cannot delete department with ${dept._count.users} user(s). Reassign or remove users first.`,
      };
    }

    await prisma.department.delete({ where: { id } });
    revalidatePath("/admin/departments");
    return { success: true };
  } catch {
    return { error: "Failed to delete department" };
  }
}

export async function assignUserToDepartment(
  userId: string,
  departmentIds: string[]
): Promise<DepartmentState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "Only Admins can assign departments" };

  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        departments: {
          set: departmentIds.map((id) => ({ id })),
        },
      },
    });

    revalidatePath("/admin/users");
    revalidatePath("/admin/departments");
    return { success: true };
  } catch {
    return { error: "Failed to assign departments" };
  }
}

/**
 * Assign departments to a project and auto-add all users in those departments
 * as project members. Called during project creation and update.
 */
export async function assignDepartmentsToProject(
  projectId: string,
  departmentIds: string[]
): Promise<DepartmentState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return { error: "Only Admins and Managers can assign departments to projects" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: { members: { select: { id: true } } },
    });

    if (!project) return { error: "Project not found" };

    if (departmentIds.length === 0) {
      // Disconnect all departments
      await prisma.project.update({
        where: { id: projectId },
        data: { departments: { set: [] } },
      });
      revalidatePath(`/projects/${projectId}`);
      revalidatePath("/projects");
      return { success: true };
    }

    // Get all active users in selected departments
    const deptUsers = await prisma.user.findMany({
      where: {
        departments: { some: { id: { in: departmentIds } } },
        isActive: true,
      },
      select: { id: true },
    });

    const existingMemberIds = new Set(project.members.map((m) => m.id));
    const newMemberIds = deptUsers
      .map((u) => u.id)
      .filter((id) => !existingMemberIds.has(id));

    // Update project: connect departments and new members
    await prisma.project.update({
      where: { id: projectId },
      data: {
        departments: {
          set: departmentIds.map((id) => ({ id })),
        },
        members: {
          connect: newMemberIds.map((id) => ({ id })),
        },
      },
    });

    // Queue invitation emails for newly added members
    const inviter = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });
    const inviterName = inviter?.name || inviter?.email || "Someone";

    for (const memberId of newMemberIds) {
      if (memberId !== session.user.id) {
        await queueEmail(memberId, "PROJECT_INVITATION", {
          projectId,
          metadata: { inviterName },
        });
      }
    }

    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/projects");
    revalidatePath("/dashboard");
    return { success: true };
  } catch {
    return { error: "Failed to assign departments to project" };
  }
}

/**
 * Get departments with their users (for project creation UI)
 */
export async function getDepartmentsWithUsers() {
  const session = await auth();
  if (!session?.user) return [];

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return [];
  }

  return prisma.department.findMany({
    orderBy: { name: "asc" },
    include: {
      users: {
        where: { isActive: true },
        select: { id: true, name: true, email: true, image: true, role: true },
      },
    },
  });
}
