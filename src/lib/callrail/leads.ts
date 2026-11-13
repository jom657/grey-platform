// CallRail calls to the client's WhatsApp group: each call goes out at most once.
// Caller names and numbers are client data, so they never appear in logs or alerts.
import prisma from "@/lib/prisma";
import { getConnectionSecrets, markConnectionBroken } from "@/lib/agencies/connections";
import { notifyDiscord } from "@/lib/notifications/discord";
import { sendAgencyLeadMessage } from "@/lib/whatsapp/agent-send";
import { CallrailApiError, getCall } from "./client";
import { formatLeadMessage } from "./message";
import type { CallrailCall } from "./parse";

/** CallRail posts up to ~20 minutes after hangup; past this we send without a recording. */
export const RECORDING_WAIT_MS = 30 * 60_000;
/** A row stuck in SENDING may have gone out, so it's failed for a person to check, not resent. */
export const STALE_SENDING_MS = 10 * 60_000;

export type HandleCallResult = "sent" | "waiting" | "skipped" | "failed";

/** The HTTP status Whapi answered a send with, or null when there was no answer. */
export function rejectedStatus(error: string): number | null {
  const m = /^Whapi \S+ → (\d{3}):/.exec(error);
  return m ? Number(m[1]) : null;
}

export async function alertAgencyLeads(clientName: string, problem: string): Promise<void> {
  // Logged too, because the Discord channel is a no-op when its env var is unset.
  console.error(`[callrail] ${clientName}: ${problem}`);
  await notifyDiscord("agency-leads", { content: `Call lead for ${clientName}: ${problem}` });
}

export async function handleCall(
  agencyId: string,
  call: CallrailCall,
  now: Date = new Date(),
): Promise<HandleCallResult> {
  const client = await prisma.clientAccount.findUnique({
    where: { callrailCompanyId: call.companyId },
    select: {
      id: true,
      businessName: true,
      agencyId: true,
      status: true,
      callrailLeadsEnabledAt: true,
      project: { select: { id: true, whatsappGroup: { select: { id: true } } } },
    },
  });
  // A company only belongs to the agency that linked it.
  if (!client || client.agencyId !== agencyId) return "skipped";
  if (client.status !== "ACTIVE" || !client.callrailLeadsEnabledAt) return "skipped";
  if (call.direction.toLowerCase() !== "inbound") return "skipped";

  const startedAt = new Date(call.startTime);
  // Never send calls from before leads were turned on.
  if (startedAt < client.callrailLeadsEnabledAt) return "skipped";

  const lead = await prisma.callrailLead.upsert({
    where: { callId: call.id },
    create: { callId: call.id, clientAccountId: client.id, callStartedAt: startedAt },
    update: {},
    select: { status: true, error: true },
  });
  if (lead.status !== "PENDING") return "skipped";

  if (!call.recordingPlayer && now.getTime() - startedAt.getTime() < RECORDING_WAIT_MS) {
    return "waiting";
  }

  const projectId = client.project?.whatsappGroup ? client.project.id : null;
  if (!projectId) {
    const skipped = await prisma.callrailLead.updateMany({
      where: { callId: call.id, status: "PENDING" },
      data: { status: "SKIPPED", error: "No WhatsApp group linked" },
    });
    if (skipped.count > 0) await alertAgencyLeads(client.businessName, "no WhatsApp group is linked, so it wasn't sent.");
    return "skipped";
  }

  // Nothing can send without the agency's number, so a retry is safe: keep it
  // pending and the tick sends it once the number is reconnected.
  try {
    await getConnectionSecrets(agencyId, "WHATSAPP");
  } catch {
    const noted = await prisma.callrailLead.updateMany({
      where: { callId: call.id, status: "PENDING", error: null },
      data: { error: "Waiting for the agency's WhatsApp number to reconnect" },
    });
    if (noted.count > 0) {
      await alertAgencyLeads(client.businessName, "waiting, the agency's WhatsApp number isn't connected. It sends after reconnecting if that's within 2 hours.");
    }
    return "waiting";
  }

  // The claim is what stops the webhook and the tick both sending this call.
  const claim = await prisma.callrailLead.updateMany({
    where: { callId: call.id, status: "PENDING" },
    data: { status: "SENDING" },
  });
  if (claim.count === 0) return "skipped";

  let error: string;
  try {
    const sent = await sendAgencyLeadMessage({ projectId, body: formatLeadMessage(call) });
    if (sent.ok) {
      await prisma.callrailLead.update({
        where: { callId: call.id },
        data: { status: "SENT", sentAt: now, whatsappMessageId: sent.messageId, error: null },
      });
      return "sent";
    }
    error = sent.error;
  } catch (err) {
    error = err instanceof Error ? err.message : "Send failed";
  }

  // WhatsApp answered with an error, so nothing went out: safe to try again on
  // the next tick (within the 2-hour poll window). Anything else (a timeout, no
  // answer) may have gone out, so it stays failed for a person to check.
  const status = rejectedStatus(error);
  if (status !== null) {
    if (status === 401 || status === 403) {
      await markConnectionBroken(agencyId, "WHATSAPP", "WhatsApp refused the agency's token");
    }
    await prisma.callrailLead.updateMany({
      where: { callId: call.id, status: "SENDING" },
      data: { status: "PENDING", error: `Will retry: ${error.slice(0, 200)}` },
    });
    if (!lead.error) {
      await alertAgencyLeads(
        client.businessName,
        "WhatsApp didn't take the message, so it wasn't sent. It retries every 5 minutes for 2 hours. Check the agency's WhatsApp connection.",
      );
    }
    return "waiting";
  }

  await prisma.callrailLead.update({
    where: { callId: call.id },
    data: { status: "FAILED", error },
  });
  await alertAgencyLeads(client.businessName, "the WhatsApp message failed and wasn't sent. Check the agency's WhatsApp connection.");
  return "failed";
}

/**
 * A webhook says a call changed. Everything we send comes from CallRail's API with
 * the agency's key, so a forged request can't invent a lead. Webhooks don't say
 * which account a call is in, so try the accounts this agency's clients use.
 */
export async function processWebhookCall(agencyId: string, callId: string): Promise<void> {
  const { apiKey } = await getConnectionSecrets(agencyId, "CALLRAIL");
  const rows = await prisma.clientAccount.findMany({
    where: { agencyId, callrailAccountId: { not: null } },
    select: { callrailAccountId: true },
    distinct: ["callrailAccountId"],
  });
  for (const { callrailAccountId } of rows) {
    if (!callrailAccountId) continue;
    let call: CallrailCall;
    try {
      call = await getCall(apiKey, callrailAccountId, callId);
    } catch (err) {
      if (err instanceof CallrailApiError && err.status === 404) continue;
      throw err;
    }
    await handleCall(agencyId, call);
    return;
  }
}
