import type { ClientAccount, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { clientAccountPatchSchema } from "./schema";
import { syncClientAccountToMagnet } from "./sync-magnet";
import { syncClientAccountToProjectOverview } from "./upsert";

// The one write path for ClientAccount edits, shared by the admin server
// action and the MCP `update_client_details` tool so they can't drift:
// validate → update → push to the magnet warehouse → mirror into the linked
// project's Client Details tab.

export async function applyClientAccountPatch(id: string, patch: unknown): Promise<ClientAccount> {
  const parsed = clientAccountPatchSchema.parse(patch);
  // businessName is required (non-nullable) — never clear it on update.
  const { businessName, ...rest } = parsed;
  const data: Prisma.ClientAccountUpdateInput = {
    ...rest,
    ...(businessName ? { businessName } : {}),
  };
  const updated = await prisma.clientAccount.update({ where: { id }, data });
  await syncClientAccountToMagnet(updated);
  await syncClientAccountToProjectOverview(id).catch(() => {});
  return updated;
}
