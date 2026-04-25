"use server";

import { randomBytes } from "crypto";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";

async function requireAdmin() {
  const session = await auth();
  if (!session?.user) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true },
  });

  if (user?.role !== "ADMIN") return null;
  return user;
}

export async function getApiKeys() {
  const admin = await requireAdmin();
  if (!admin) return [];

  return prisma.agentAccessKey.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      createdBy: { select: { name: true, email: true } },
    },
  });
}

export async function createApiKey(name: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "Unauthorized" };

  if (!name || name.trim().length === 0) {
    return { error: "API key name is required" };
  }

  const key = `mm_${randomBytes(32).toString("hex")}`;

  await prisma.agentAccessKey.create({
    data: {
      name: name.trim(),
      key,
      createdById: admin.id,
    },
  });

  revalidatePath("/admin/api-keys");

  // Return the full key only on creation — it won't be shown again
  return { success: true, key };
}

export async function deleteApiKey(id: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "Unauthorized" };

  await prisma.agentAccessKey.delete({ where: { id } });

  revalidatePath("/admin/api-keys");
  return { success: true };
}
