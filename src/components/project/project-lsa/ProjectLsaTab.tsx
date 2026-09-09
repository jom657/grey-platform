"use client";

import { LsaInboxView } from "@/components/lsa/LsaInboxView";
import {
  listProjectLsaLeads,
  getLsaLeadThread,
  sendLsaManualReply,
  markLsaLead,
  submitLsaLeadFeedback,
  reconcileProjectLsaLeads,
} from "@/actions/lsa-automation";

/**
 * Per-project LSA inbox — a thin wrapper over the shared, actionable
 * LsaInboxView (same component the Tools page uses), wired to the
 * project-scoped server actions.
 */
export function ProjectLsaTab({ projectId }: { projectId: string }) {
  return (
    <LsaInboxView
      loadLeads={() => listProjectLsaLeads(projectId)}
      loadThread={(leadId) => getLsaLeadThread(projectId, leadId)}
      onRefresh={() => reconcileProjectLsaLeads(projectId)}
      actions={{
        onReply: (leadId, text) => sendLsaManualReply(projectId, leadId, text),
        onMark: (leadId, status) => markLsaLead(projectId, leadId, status),
        onFeedback: (leadId, rating) => submitLsaLeadFeedback(projectId, leadId, rating),
      }}
    />
  );
}
