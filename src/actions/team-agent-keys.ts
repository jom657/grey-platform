"use server";

// Team agent keys (team agent MCP, Task 2). ADMIN only, like the card on Settings → Agencies.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/agents/auth";
import prisma from "@/lib/prisma";
import { createTeamKey, revokeTeamKey } from "@/lib/team-mcp/keys";

const DENIED = "Only admins can manage agent keys";

export async function createTeamAgentKey(
  name: string,
  agencyIds: string[],
): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  let userId: string;
  try {
    ({ userId } = await requireAdmin());
  } catch {
    return { ok: false, error: DENIED };
  }
  const trimmed = String(name ?? "").trim();
  if (trimmed.length < 1 || trimmed.length > 80) return { ok: false, error: "Name must be 1 to 80 characters" };
  const ids = [...new Set((Array.isArray(agencyIds) ? agencyIds : []).map(String))];
  if (ids.length) {
    const found = await prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length) return { ok: false, error: "One of the agencies doesn't exist" };
  }
  try {
    const { key } = await createTeamKey(trimmed, ids, userId);
    revalidatePath("/admin/agencies");
    return { ok: true, key };
  } catch {
    return { ok: false, error: "Couldn't create the key" };
  }
}

export async function revokeTeamAgentKey(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: DENIED };
  }
  try {
    await revokeTeamKey(String(id ?? ""));
  } catch {
    return { ok: false, error: "Couldn't revoke the key" };
  }
  revalidatePath("/admin/agencies");
  return { ok: true };
}
