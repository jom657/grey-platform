"use server";

import { compare, hash } from "bcryptjs";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export interface ProfileResult {
  error?: string;
  success?: boolean;
}

export async function updateProfileName(name: string): Promise<ProfileResult> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Not authenticated" };

  const trimmed = name.trim();
  if (!trimmed) return { error: "Name is required" };

  try {
    await prisma.user.update({
      where: { id: session.user.id },
      data: { name: trimmed },
    });
    return { success: true };
  } catch {
    return { error: "Failed to update name" };
  }
}

export async function updatePassword(
  currentPassword: string,
  newPassword: string
): Promise<ProfileResult> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Not authenticated" };

  if (!newPassword || newPassword.length < 6) {
    return { error: "New password must be at least 6 characters" };
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { password: true },
    });

    if (!user?.password) {
      return { error: "No password set for this account" };
    }

    const isValid = await compare(currentPassword, user.password);
    if (!isValid) {
      return { error: "Current password is incorrect" };
    }

    const hashed = await hash(newPassword, 12);
    await prisma.user.update({
      where: { id: session.user.id },
      data: { password: hashed },
    });

    return { success: true };
  } catch {
    return { error: "Failed to update password" };
  }
}
