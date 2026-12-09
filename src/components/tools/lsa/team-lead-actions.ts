import {
  archiveClientLsaCall,
  dismissClientLsaProposal,
  getClientLsaLeadDetail,
  getClientLsaLeadThread,
  listClientLsaLeads,
  markClientLsaLead,
  markClientLsaRead,
  pushLeadStatusToGoogle,
  reconcileClientLsaMessages,
  sendClientLsaReply,
  submitClientLsaFeedback,
  submitClientLsaRating,
  transcribeClientLsaCall,
} from "@/actions/lsa-automation";
import type { LsaLeadActions } from "./lsa-lead-actions";

/** The team's lead actions bound to one LSA id. Call it in a server component (bound server actions). */
export function teamLsaLeadActions(lsaCustomerId: string): LsaLeadActions {
  return {
    load: listClientLsaLeads.bind(null, lsaCustomerId),
    thread: getClientLsaLeadThread.bind(null, lsaCustomerId),
    detail: getClientLsaLeadDetail.bind(null, lsaCustomerId),
    markRead: markClientLsaRead.bind(null, lsaCustomerId),
    reply: sendClientLsaReply.bind(null, lsaCustomerId),
    setStatus: markClientLsaLead.bind(null, lsaCustomerId),
    submitProposal: submitClientLsaRating.bind(null, lsaCustomerId),
    dismissProposal: dismissClientLsaProposal.bind(null, lsaCustomerId),
    submitFeedback: submitClientLsaFeedback.bind(null, lsaCustomerId),
    reconcile: reconcileClientLsaMessages.bind(null, lsaCustomerId),
    pushStatus: pushLeadStatusToGoogle.bind(null, lsaCustomerId),
    transcribeCall: transcribeClientLsaCall.bind(null, lsaCustomerId),
    archiveCall: archiveClientLsaCall.bind(null, lsaCustomerId),
  };
}
