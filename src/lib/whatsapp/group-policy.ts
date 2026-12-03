import prisma from "@/lib/prisma";
import { decryptKey } from "@/lib/agents/security/crypto";
import type { WhatsappMode } from "@/lib/agencies/constants";

/**
 * What may happen in a client's WhatsApp group. Every group runs on its agency's
 * own number (Magnet's included), and the number's mode decides:
 *   READ_ONLY (default): the agency's own staff use that number, so anything sent
 *     there reads as if they wrote it. Only automatic lead messages go out
 *     (sendAgencyLeadMessage), and messages don't create tasks.
 *   FULL: the team runs the number (set by a platform admin): manual sends,
 *     system messages, /task and pin.
 */

/** The owning agency's id when this project is white label, else null (client-email silence, not WhatsApp). */
export async function whiteLabelAgencyId(projectId: string): Promise<string | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { agency: { select: { id: true, kind: true } } },
  });
  const agency = project?.agency;
  return agency?.kind === "WHITE_LABEL" ? agency.id : null;
}

/** The project's own agency (the number its group runs on). Null when the project is gone. */
export async function projectAgencyId(projectId: string): Promise<string | null> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { agencyId: true } });
  return project?.agencyId ?? null;
}

/** An agency's WhatsApp mode: READ_ONLY unless its connection says FULL. No connection → READ_ONLY. */
export async function whatsappModeFor(agencyId: string): Promise<WhatsappMode> {
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service: "WHATSAPP" } },
    select: { secretsEnc: true },
  });
  if (!row) return "READ_ONLY";
  try {
    const secrets = JSON.parse(decryptKey(row.secretsEnc)) as { mode?: string };
    return secrets.mode === "FULL" ? "FULL" : "READ_ONLY";
  } catch {
    return "READ_ONLY";
  }
}

/** The phone of the number that serves this project (its agency's WHATSAPP connection label), or "". */
export async function projectNumberPhone(projectId: string): Promise<string> {
  const agencyId = await projectAgencyId(projectId);
  if (!agencyId) return "";
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service: "WHATSAPP" } },
    select: { label: true },
  });
  return row?.label ?? "";
}

/** The team may send, post system messages and make tasks only on a FULL number. */
export async function groupAllowsManualSend(projectId: string): Promise<boolean> {
  const agencyId = await projectAgencyId(projectId);
  return !!agencyId && (await whatsappModeFor(agencyId)) === "FULL";
}

export const WHITE_LABEL_READ_ONLY = "This group uses the agency's own number, so it's read only";
