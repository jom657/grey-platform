import {
  dismissPortalLsaProposal,
  getPortalLsaLead,
  getPortalLsaLeadThread,
  listPortalLsaLeads,
  markPortalLsaRead,
  sendPortalLsaReply,
  setPortalLsaLeadStatus,
  submitPortalLsaFeedback,
  submitPortalLsaProposal,
} from "@/actions/portal-tools/lsa";
import type { LsaLeadActions } from "@/components/tools/lsa/lsa-lead-actions";

/**
 * The agency portal's lead actions bound to one LSA id. Call it in a server component (bound server
 * actions). The team-only ones (reconcile, Google status push, call recordings) are left out.
 */
export function portalLsaLeadActions(lsaCustomerId: string): LsaLeadActions {
  return {
    load: listPortalLsaLeads.bind(null, lsaCustomerId),
    thread: getPortalLsaLeadThread.bind(null, lsaCustomerId),
    detail: getPortalLsaLead.bind(null, lsaCustomerId),
    markRead: markPortalLsaRead.bind(null, lsaCustomerId),
    reply: sendPortalLsaReply.bind(null, lsaCustomerId),
    setStatus: setPortalLsaLeadStatus.bind(null, lsaCustomerId),
    submitProposal: submitPortalLsaProposal.bind(null, lsaCustomerId),
    dismissProposal: dismissPortalLsaProposal.bind(null, lsaCustomerId),
    submitFeedback: submitPortalLsaFeedback.bind(null, lsaCustomerId),
  };
}
