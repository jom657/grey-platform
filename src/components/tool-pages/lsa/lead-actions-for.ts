import {
  archiveClientLsaCall,
  pushLeadStatusToGoogle,
  reconcileClientLsaMessages,
  transcribeClientLsaCall,
} from "@/actions/lsa-automation";
import type { LsaLeadActions } from "@/components/tools/lsa/lsa-lead-actions";
import { portalLsaLeadActions } from "./portal-lead-actions";

/**
 * The lead actions for the portal's LSA leads inbox and lead page, bound to one LSA id. Call it in a
 * server component. Everyone gets the portal actions (write guard, ownership). A team ADMIN /
 * MANAGER (`viewer === "team" && canWrite`, from the server) also gets the team-only ones that the
 * old team pages had: live reconcile from Google, the Google status push and call recordings
 * (transcribe, archive). They are the team actions, with their own `requireAdminOrManager` guard.
 * Agency users and a read-only MEMBER never get them.
 */
export function lsaLeadActionsFor(lsaCustomerId: string, me: { viewer: "agency" | "team"; canWrite: boolean }): LsaLeadActions {
  const portal = portalLsaLeadActions(lsaCustomerId);
  if (me.viewer !== "team" || !me.canWrite) return portal;
  return {
    ...portal,
    reconcile: reconcileClientLsaMessages.bind(null, lsaCustomerId),
    pushStatus: pushLeadStatusToGoogle.bind(null, lsaCustomerId),
    transcribeCall: transcribeClientLsaCall.bind(null, lsaCustomerId),
    archiveCall: archiveClientLsaCall.bind(null, lsaCustomerId),
  };
}
