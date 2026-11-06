import prisma from "@/lib/prisma";
import { getAgencyForProject } from "@/lib/agencies/agency";
import { getConnectionSecrets } from "@/lib/agencies/connections";
import { listWhapiChatMessages } from "./provider/whapi";
import { handleIncomingMessage, type WhapiMessage } from "./whapi-webhook-handler";

// Re-read a few minutes before the newest stored message so anything that
// arrived out of order around the gap is caught. Duplicates are no-ops.
const OVERLAP_SECONDS = 10 * 60;
const PAGE_SIZE = 500; // Whapi's max
const MAX_PAGES_PER_GROUP = 20; // 10k messages, bounds one group's runtime

export interface GroupReconcileResult {
  groupId: string;
  name: string;
  scanned: number;
  recovered: number;
  error?: string;
}

export interface ReconcileResult {
  groups: GroupReconcileResult[];
  recovered: number;
}

/**
 * Recover messages whose webhook never reached MagnetOS. For every linked
 * group, reads Whapi's history from the newest stored message onward and
 * replays it through the webhook handler, which stores what's missing and
 * runs its /task and 📌 triggers once. Groups run one at a time; one
 * group's failure doesn't stop the rest.
 */
export async function reconcileWhatsappGroups(): Promise<ReconcileResult> {
  const groups = await prisma.whatsappGroup.findMany({
    select: { id: true, projectId: true, waGroupId: true, name: true, createdAt: true },
    orderBy: { name: "asc" },
  });

  const results: GroupReconcileResult[] = [];
  for (const group of groups) {
    results.push(await reconcileGroup(group));
  }

  return {
    groups: results,
    recovered: results.reduce((sum, r) => sum + r.recovered, 0),
  };
}

async function reconcileGroup(group: {
  id: string;
  projectId: string;
  waGroupId: string;
  name: string;
  createdAt: Date;
}): Promise<GroupReconcileResult> {
  const result: GroupReconcileResult = {
    groupId: group.id,
    name: group.name,
    scanned: 0,
    recovered: 0,
  };

  try {
    // A white-label group is only readable with its agency's number.
    const agency = await getAgencyForProject(group.projectId);
    const token =
      agency.kind === "WHITE_LABEL"
        ? (await getConnectionSecrets(agency.id, "WHATSAPP")).token
        : undefined;

    const newest = await prisma.whatsappMessage.findFirst({
      where: { groupId: group.id },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true },
    });
    const since = newest?.timestamp ?? group.createdAt;
    const timeFrom = Math.floor(since.getTime() / 1000) - OVERLAP_SECONDS;

    for (let page = 0; page < MAX_PAGES_PER_GROUP; page++) {
      const messages = await listWhapiChatMessages<WhapiMessage>(
        group.waGroupId,
        {
          timeFrom,
          offset: page * PAGE_SIZE,
          count: PAGE_SIZE,
        },
        token
      );

      for (const m of messages) {
        result.scanned++;
        const outcome = await handleIncomingMessage(
          {
            ...m,
            chat_id: m.chat_id ?? group.waGroupId,
          },
          { agencyId: agency.kind === "WHITE_LABEL" ? agency.id : undefined }
        );
        if (outcome === "stored") result.recovered++;
      }

      if (messages.length < PAGE_SIZE) break;
    }

    await prisma.whatsappGroup.update({
      where: { id: group.id },
      data: { syncedAt: new Date() },
    });
  } catch (err) {
    result.error = err instanceof Error ? err.message : "Reconcile failed";
    console.error(`[whatsapp-reconcile] ${group.name} (${group.waGroupId}):`, err);
  }

  return result;
}
