"use server";

// What staff do with agency agents' work (Plan 5, Task 6): save a deliverable to Drive, send it to
// WordPress as a draft, accept or dismiss a proposal, save a reply's large file to Drive (W3 Task 2),
// approve, edit, dismiss or cancel an agent action (W3 Task 6). The agency always comes from the portal
// session; each row is found through tenantDb(agencyId) (another agency's id and a missing one both
// give "Not found."), the agency's switch for the row's agent is checked server-side (not for cancelling
// a schedule, which only stops something), then the work is done in src/lib/agency-agents/deliver.ts.
// Every action changes data, so each calls requirePortalWrite() first (a team MEMBER viewer can read
// the work but not act on it).
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agentAccessBlock, RUNNABLE_AGENT_KEYS, type RunnableAgentKey } from "@/lib/agency-agents/features";
import { isAgentFileName } from "@/lib/agency-agents/file-name";
import {
  acceptProposal,
  dismissProposal,
  saveDeliverableToDrive,
  saveLargeFileToDrive,
  sendDeliverableToWordPress,
  type DecideResult,
  type DeliverResult,
} from "@/lib/agency-agents/deliver";
import {
  approveAction,
  cancelActionSchedule,
  dismissAction,
  editAction,
  type ApproveResult,
} from "@/lib/agency-agents/actions/run";

type Fail = { ok: false; error: string };

const NOT_FOUND = "Not found.";
const NOT_RUNNABLE = "This agent isn't available yet.";

function validId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 64;
}

/** Why this agency can't act on this agent's work, or null (Agency is platform-only, so raw prisma). */
async function agentBlock(agencyId: string, agentKey: string): Promise<string | null> {
  if (!(RUNNABLE_AGENT_KEYS as readonly string[]).includes(agentKey)) return NOT_RUNNABLE;
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  if (!agency) return NOT_FOUND;
  return agentAccessBlock(agency, agentKey as RunnableAgentKey);
}

type Writer = { agencyId: string; userId: string };

type Owned = { ok: true; id: string; clientAccountId: string | null };

/** The row's id (and client) once it is the writer's agency's and its agent is on for that agency. */
async function ownRow(me: Writer, kind: "deliverable" | "proposal" | "message", id: unknown): Promise<Owned | Fail> {
  if (!validId(id)) return { ok: false, error: NOT_FOUND };
  const db = tenantDb(me.agencyId);
  const row: { id: string; agentKey: string; clientAccountId?: string | null } | null =
    kind === "deliverable"
      ? await db.agentDeliverable.findFirst({ where: { id }, select: { id: true, agentKey: true, clientAccountId: true } })
      : kind === "proposal"
        ? await db.agentProposal.findFirst({ where: { id }, select: { id: true, agentKey: true, clientAccountId: true } })
        : await db.agentChatMessage
            .findFirst({ where: { id }, select: { id: true, chat: { select: { agentKey: true, clientAccountId: true } } } })
            .then((m) => (m ? { id: m.id, agentKey: m.chat.agentKey, clientAccountId: m.chat.clientAccountId } : null));
  if (!row) return { ok: false, error: NOT_FOUND };
  const blocked = await agentBlock(me.agencyId, row.agentKey);
  if (blocked) return { ok: false, error: blocked };
  return { ok: true, id: row.id, clientAccountId: row.clientAccountId ?? null };
}

/** Refreshes the client page an action card sits on. */
function revalidateClient(clientAccountId: string | null): void {
  if (!clientAccountId) return;
  try {
    revalidatePath(`/portal/clients/${clientAccountId}`);
  } catch {
    // Outside a request scope.
  }
}

/** Saves a deliverable to the client's Drive (Doc + its files). Returns the Doc's link. */
export async function saveAgentDeliverableToDrive(deliverableId: string): Promise<DeliverResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "deliverable", deliverableId);
  if (!row.ok) return row;
  return saveDeliverableToDrive(w.me.agencyId, row.id);
}

/** Sends a blog post or page deliverable to the client's WordPress as a draft. Returns the edit link. */
export async function sendAgentDeliverableToWordPress(deliverableId: string): Promise<DeliverResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "deliverable", deliverableId);
  if (!row.ok) return row;
  return sendDeliverableToWordPress(w.me.agencyId, row.id);
}

/** Saves one of a reply's large files (kept on the sidecar for 7 days) to the client's Drive. Returns its link. */
export async function saveAgentLargeFileToDrive(messageId: string, name: string): Promise<DeliverResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "message", messageId);
  if (!row.ok) return row;
  if (typeof name !== "string" || !isAgentFileName(name)) return { ok: false, error: NOT_FOUND };
  return saveLargeFileToDrive(w.me.agencyId, row.id, name);
}

/** Accepts a Brain update or task suggestion and applies it. */
export async function acceptAgentProposal(proposalId: string): Promise<DecideResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "proposal", proposalId);
  if (!row.ok) return row;
  return acceptProposal(w.me.agencyId, row.id, w.me.userId);
}

/** Dismisses a suggestion. */
export async function dismissAgentProposal(proposalId: string): Promise<DecideResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "proposal", proposalId);
  if (!row.ok) return row;
  return dismissProposal(w.me.agencyId, row.id, w.me.userId);
}

/**
 * Approves an agent action and runs it (options only for kinds that take them, e.g. ticked profile
 * fields). `version` is the one the card showed: a changed action is refused, never run unseen.
 */
export async function approveAgentAction(id: string, version: number, approval?: unknown): Promise<ApproveResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "proposal", id);
  if (!row.ok) return row;
  const res = await approveAction(w.me.agencyId, row.id, w.me.userId, version, approval);
  revalidateClient(row.clientAccountId);
  return res;
}

/** Saves staff's edit of a pending or failed agent action. `version` is the one the card showed. */
export async function editAgentAction(
  id: string,
  payload: unknown,
  version: number,
): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "proposal", id);
  if (!row.ok) return row;
  const res = await editAction(w.me.agencyId, row.id, w.me.userId, payload, version);
  revalidateClient(row.clientAccountId);
  return res;
}

/** Dismisses a pending or failed agent action. */
export async function dismissAgentAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  const row = await ownRow(w.me, "proposal", id);
  if (!row.ok) return row;
  const res = await dismissAction(w.me.agencyId, row.id, w.me.userId);
  revalidateClient(row.clientAccountId);
  return res;
}

/**
 * Cancels the schedule of a done agent action (a scheduled post). Cancelling only stops something, so
 * the row is found through the tenant alone, without the agent switch: a post approved before the agent
 * (or AI agents) was turned off can still be stopped.
 */
export async function cancelAgentActionSchedule(id: string): Promise<ApproveResult> {
  const w = await requirePortalWrite();
  if (!w.ok) return { ok: false, error: w.error };
  if (!validId(id)) return { ok: false, error: NOT_FOUND };
  const row = await tenantDb(w.me.agencyId).agentProposal.findFirst({ where: { id, kind: "ACTION" }, select: { id: true, clientAccountId: true } });
  if (!row) return { ok: false, error: NOT_FOUND };
  const res = await cancelActionSchedule(w.me.agencyId, row.id, w.me.userId);
  revalidateClient(row.clientAccountId);
  return res;
}
