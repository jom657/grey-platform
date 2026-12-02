import type { ClientAccount, Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { idFieldsOf, syncClientDataSourceIds } from "@/lib/platform/data-source-ids";
import { clientAccountPatchSchema } from "./schema";
import { syncClientAccountToMagnet } from "./sync-magnet";
import { syncClientAccountToProjectOverview } from "./upsert";

// The one write path for ClientAccount edits, shared by the admin server
// action and the MCP `update_client_details` tool so they can't drift:
// validate → update → push to the magnet warehouse → mirror into the linked
// project's Client Details tab.

export async function applyClientAccountPatch(
  id: string,
  patch: unknown,
  // syncMagnet: false skips the magnet warehouse push (archive passes it: no new
  // uses of the magnet database; the push goes away entirely in B0).
  opts: { cascadeProjects?: boolean; syncMagnet?: boolean } = {}
): Promise<ClientAccount> {
  const parsed = clientAccountPatchSchema.parse(patch);
  // businessName is required (non-nullable) — never clear it on update.
  const { businessName, ...rest } = parsed;
  const data: Prisma.ClientAccountUpdateInput = {
    ...rest,
    ...(businessName ? { businessName } : {}),
  };
  const before = parsed.status
    ? await prisma.clientAccount.findUnique({ where: { id }, select: { status: true } })
    : null;
  // The GBP / LSA id fields are mirrored into ClientDataSourceId in the same
  // transaction (an id on another client refuses the whole edit).
  const idFields = idFieldsOf(parsed);
  const updated = idFields
    ? await prisma.$transaction(async (tx) => {
        const row = await tx.clientAccount.update({ where: { id }, data });
        await syncClientDataSourceIds(tx, id, idFields);
        return row;
      })
    : await prisma.clientAccount.update({ where: { id }, data });
  clearAgencyGoogleCache();
  if (opts.syncMagnet !== false) await syncClientAccountToMagnet(updated);
  await syncClientAccountToProjectOverview(id).catch(() => {});
  if (opts.cascadeProjects !== false && before && before.status !== updated.status) {
    await cascadeClientStatusToProjects(id, updated.status === "ARCHIVED");
  }
  return updated;
}

/**
 * Cancelling a client (ARCHIVED) cancels its projects; reactivating it restores
 * its cancelled projects to IN_PROGRESS (the prior status isn't stored).
 */
async function cascadeClientStatusToProjects(clientAccountId: string, cancelled: boolean) {
  const res = cancelled
    ? await prisma.project.updateMany({
        where: { clientAccountId, status: { not: "CANCELED" } },
        data: { status: "CANCELED", endedAt: null },
      })
    : await prisma.project.updateMany({
        where: { clientAccountId, status: "CANCELED" },
        data: { status: "IN_PROGRESS", endedAt: null },
      });
  if (res.count === 0) return;
  try {
    revalidatePath("/projects");
  } catch {
    // Outside a request scope — nothing to revalidate.
  }
}
