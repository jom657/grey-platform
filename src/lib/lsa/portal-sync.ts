import { agencyForLsaCustomer } from "@/lib/agencies/google";
import prisma from "@/lib/prisma";
import { LsaLeadStatus } from "@prisma/client";
import { outboundAllowed } from "@/lib/platform/outbound";

export type PortalAction = "BOOKED" | "ARCHIVE";

export type PortalSyncErrorCode =
  | "SESSION_EXPIRED"
  | "LEAD_NOT_FOUND"
  | "ACCESS_DENIED"
  | "UI_CHANGED"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED"
  | "UNKNOWN";

export type PortalSyncResult =
  | { ok: true }
  | { ok: false; code: PortalSyncErrorCode; error: string };

const KNOWN_CODES: PortalSyncErrorCode[] = [
  "SESSION_EXPIRED",
  "LEAD_NOT_FOUND",
  "ACCESS_DENIED",
  "UI_CHANGED",
  "RATE_LIMITED",
  "UNKNOWN",
];

/**
 * Ask the sidecar to push Mark Booked / Archive into the LSA provider dashboard.
 * The sidecar owns the bot Google session; MagnetOS only calls it over Bearer.
 * Never throws — always resolves to a typed result.
 */
export async function pushLeadStatusToPortal(params: {
  lsaCustomerId: string;
  googleLeadId: string;
  action: PortalAction;
}): Promise<PortalSyncResult> {
  if (!outboundAllowed("lsa", params.googleLeadId)) {
    return { ok: false, code: "NOT_CONFIGURED", error: "LSA portal sync is off (OUTBOUND_MODE)" };
  }
  const base = process.env.CLAUDE_SIDECAR_URL;
  const token = process.env.CLAUDE_SIDECAR_TOKEN;
  if (!base || !token) {
    return { ok: false, code: "NOT_CONFIGURED", error: "Sidecar URL/token not configured" };
  }
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/lsa/lead-status`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const b = (body ?? {}) as { ok?: boolean; code?: string; error?: string };
    if (res.ok && b.ok) return { ok: true };
    const code = KNOWN_CODES.includes(b.code as PortalSyncErrorCode)
      ? (b.code as PortalSyncErrorCode)
      : "UNKNOWN";
    return { ok: false, code, error: b.error ?? `Sidecar returned ${res.status}` };
  } catch (err) {
    return { ok: false, code: "UNKNOWN", error: err instanceof Error ? err.message : "Request failed" };
  }
}

const ACTION_TO_STATUS: Record<PortalAction, LsaLeadStatus> = {
  BOOKED: LsaLeadStatus.BOOKED,
  ARCHIVE: LsaLeadStatus.ARCHIVED,
};

/**
 * Push one lead's Booked/Archive to the portal and record the outcome.
 * - Verifies the lead belongs to the customer and the client has portalSyncEnabled.
 * - Idempotent: an already-SYNCED matching action returns ok without re-pushing.
 * - Sets the MagnetOS-internal status too, so Booked/Archived stays consistent.
 * - On failure records FAILED + the error; never throws.
 */
export async function syncLeadStatus(
  lsaCustomerId: string,
  leadId: string,
  action: PortalAction
): Promise<PortalSyncResult> {
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) {
    return { ok: false, code: "LEAD_NOT_FOUND", error: "Lead not found for this account" };
  }
  // The sidecar pushes this with our own bot Google session.
  if (await agencyForLsaCustomer(lsaCustomerId)) {
    return { ok: false, code: "ACCESS_DENIED", error: "Google sync isn't available for white label clients" };
  }
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg?.portalSyncEnabled) {
    return { ok: false, code: "ACCESS_DENIED", error: "Google sync is not enabled for this client" };
  }
  if (lead.googleStatusSyncState === "SYNCED" && lead.googleStatusSyncAction === action) {
    return { ok: true };
  }

  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { googleStatusSyncState: "PENDING", googleStatusSyncAction: action, googleStatusSyncError: null },
  });

  const res = await pushLeadStatusToPortal({ lsaCustomerId, googleLeadId: lead.googleLeadId, action });

  if (res.ok) {
    await prisma.lsaLead.update({
      where: { id: leadId },
      data: {
        status: ACTION_TO_STATUS[action],
        googleStatusSyncState: "SYNCED",
        googleStatusSyncedAt: new Date(),
        googleStatusSyncError: null,
      },
    });
  } else {
    await prisma.lsaLead.update({
      where: { id: leadId },
      data: { googleStatusSyncState: "FAILED", googleStatusSyncError: res.error },
    });
  }
  return res;
}
