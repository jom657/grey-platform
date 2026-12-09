import type { LsaLeadDetail, LsaLeadListItem, LsaThreadMessage } from "@/actions/lsa-automation";

/** What a lead action returns: the team actions answer `{ error }`, the portal ones `{ ok: false, error }`. */
export type LsaActionResult = { ok: true } | { error: string };

/**
 * The lead actions the leads inbox and the lead page call, all bound to one LSA customer id
 * (server actions `.bind(null, lsaCustomerId)` by the page). The team pages pass the team actions,
 * the agency portal its own. The optional ones are team-only and hidden when left out.
 */
export type LsaLeadActions = {
  load(): Promise<LsaLeadListItem[]>;
  thread(leadId: string): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] } | null>;
  detail(leadId: string): Promise<LsaLeadDetail | null>;
  markRead(): Promise<LsaActionResult>;
  reply(leadId: string, text: string): Promise<LsaActionResult>;
  setStatus(leadId: string, status: "BOOKED" | "ARCHIVED" | "NEW"): Promise<LsaActionResult>;
  submitProposal(leadId: string): Promise<LsaActionResult>;
  dismissProposal(leadId: string): Promise<LsaActionResult>;
  submitFeedback(leadId: string, rating: "GOOD" | "BAD", reason?: string): Promise<LsaActionResult>;
  /** Team only: live pull from Google. */
  reconcile?(): Promise<{ ok: true; leads: number; withMessages: number; savedRecordings: number } | { error: string }>;
  /** Team only: push Booked / Archive to the LSA dashboard (pilot). */
  pushStatus?(leadId: string, action: "BOOKED" | "ARCHIVE"): Promise<LsaActionResult>;
  /** Team only: call recordings (they play through a team-only route). */
  transcribeCall?(messageId: string): Promise<LsaActionResult>;
  archiveCall?(messageId: string): Promise<LsaActionResult>;
};
