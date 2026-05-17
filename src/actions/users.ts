"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Role } from "@prisma/client";
import { hash } from "bcryptjs";

export interface UserWithDetails {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: Role;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  _count: {
    ownedProjects: number;
    projects: number;
    assignedTasks: number;
  };
  projects: {
    id: string;
    name: string;
  }[];
}

// Check if current user is admin
async function checkAdmin(): Promise<{ isAdmin: boolean; userId?: string }> {
  const session = await auth();
  if (!session?.user) {
    return { isAdmin: false };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return {
    isAdmin: currentUser?.role === "ADMIN",
    userId: session.user.id,
  };
}

export async function getUsers(): Promise<UserWithDetails[]> {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) {
    return [];
  }

  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      role: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          ownedProjects: true,
          projects: true,
          assignedTasks: true,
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

  return users as UserWithDetails[];
}

export async function getUser(userId: string): Promise<UserWithDetails | null> {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      role: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          ownedProjects: true,
          projects: true,
          assignedTasks: true,
        },
      },
      projects: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  return user as UserWithDetails | null;
}

export async function getAllProjects(): Promise<{ id: string; name: string }[]> {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) {
    return [];
  }

  return prisma.project.findMany({
    select: {
      id: true,
      name: true,
    },
    orderBy: { name: "asc" },
  });
}

export async function createUser(data: {
  email: string;
  name: string;
  password: string;
  role: Role;
}): Promise<{ success: boolean; user?: UserWithDetails; error?: string }> {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) {
    return { success: false, error: "Unauthorized" };
  }

  // CLIENT users authenticate via magic-link, no password required.
  const isClient = data.role === "CLIENT";

  // Validate password length (skipped for CLIENT)
  if (!isClient && data.password.length < 6) {
    return { success: false, error: "Password must be at least 6 characters" };
  }

  // Check if email already exists
  const existingUser = await prisma.user.findUnique({
    where: { email: data.email },
  });

  if (existingUser) {
    return { success: false, error: "Email already exists" };
  }

  try {
    const hashedPassword = isClient ? null : await hash(data.password, 12);

    const user = await prisma.user.create({
      data: {
        email: data.email,
        name: data.name,
        password: hashedPassword,
        role: data.role,
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            ownedProjects: true,
            projects: true,
            assignedTasks: true,
          },
        },
        projects: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    revalidatePath("/admin/users");
    return { success: true, user: user as UserWithDetails };
  } catch (error: unknown) {
    console.error("Failed to create user:", error);
    const errorMessage = error instanceof Error ? error.message : "Failed to create user";
    return { success: false, error: errorMessage };
  }
}

export async function updateUser(
  userId: string,
  data: {
    name?: string;
    email?: string;
    role?: Role;
  }
): Promise<{ success: boolean; error?: string }> {
  const { isAdmin, userId: currentUserId } = await checkAdmin();
  if (!isAdmin) {
    return { success: false, error: "Unauthorized" };
  }

  // Prevent admin from demoting themselves
  if (userId === currentUserId && data.role && data.role !== "ADMIN") {
    return { success: false, error: "You cannot demote yourself" };
  }

  // Check if email already exists (if changing email)
  if (data.email) {
    const existingUser = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (existingUser && existingUser.id !== userId) {
      return { success: false, error: "Email already exists" };
    }
  }

  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.email !== undefined && { email: data.email }),
        ...(data.role !== undefined && { role: data.role }),
      },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch (error: unknown) {
    console.error("Failed to update user:", error);
    const errorMessage = error instanceof Error ? error.message : "Failed to update user";
    return { success: false, error: errorMessage };
  }
}

export async function updateUserRole(
  userId: string,
  role: Role
): Promise<{ success: boolean; error?: string }> {
  return updateUser(userId, { role });
}

export async function resetUserPassword(
  userId: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) {
    return { success: false, error: "Unauthorized" };
  }

  if (newPassword.length < 6) {
    return { success: false, error: "Password must be at least 6 characters" };
  }

  try {
    const hashedPassword = await hash(newPassword, 12);

    await prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch {
    return { success: false, error: "Failed to reset password" };
  }
}

export async function toggleUserActive(
  userId: string
): Promise<{ success: boolean; isActive?: boolean; error?: string }> {
  const { isAdmin, userId: currentUserId } = await checkAdmin();
  if (!isAdmin) {
    return { success: false, error: "Unauthorized" };
  }

  // Prevent admin from disabling themselves
  if (userId === currentUserId) {
    return { success: false, error: "You cannot disable yourself" };
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true },
    });

    if (!user) {
      return { success: false, error: "User not found" };
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { isActive: !user.isActive },
      select: { isActive: true },
    });

    revalidatePath("/admin/users");
    return { success: true, isActive: updated.isActive };
  } catch {
    return { success: false, error: "Failed to toggle user status" };
  }
}

export async function assignUserToProjects(
  userId: string,
  projectIds: string[]
): Promise<{ success: boolean; error?: string }> {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        projects: {
          set: projectIds.map((id) => ({ id })),
        },
      },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch {
    return { success: false, error: "Failed to assign projects" };
  }
}

export async function deleteUser(
  userId: string
): Promise<{ success: boolean; error?: string }> {
  const { isAdmin, userId: currentUserId } = await checkAdmin();
  if (!isAdmin) {
    return { success: false, error: "Unauthorized" };
  }

  // Prevent admin from deleting themselves
  if (userId === currentUserId) {
    return { success: false, error: "You cannot delete yourself" };
  }

  try {
    await prisma.user.delete({
      where: { id: userId },
    });

    revalidatePath("/admin/users");
    return { success: true };
  } catch {
    return { success: false, error: "Failed to delete user" };
  }
}

export async function isAdmin(): Promise<boolean> {
  const { isAdmin } = await checkAdmin();
  return isAdmin;
}
