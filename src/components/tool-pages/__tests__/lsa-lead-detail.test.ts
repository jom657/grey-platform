/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { LeadDetailView } from "@/components/tools/lsa/LeadDetailView";
import type { LsaLeadActions } from "@/components/tools/lsa/lsa-lead-actions";
import type { LsaLeadDetail } from "@/actions/lsa-automation";

const detail = {
  id: "L1", googleLeadId: "g1", leadType: "MESSAGE", service: "Plumbing", category: null, contactName: null, phone: null,
  leadCharged: null, creditState: null, googleStatus: null, note: null, callSummary: null, callCategory: null,
  googleStatusSyncState: "NONE", googleStatusSyncAction: null, googleStatusSyncError: null, portalSyncEnabled: false,
  status: "BOOKED", leadCreatedAt: null, lastMessageAt: null, feedbackSubmitted: false, rating: null,
  ratingProposal: "BAD", reasonCategory: "SPAM", rationale: "Spam", confidence: 90, messages: [],
} as LsaLeadDetail;
const actions = {} as LsaLeadActions;
const html = (readOnly: boolean) =>
  renderToStaticMarkup(createElement(LeadDetailView, { lsaCustomerId: "111", businessName: "Alpha", detail, actions, basePath: "/portal/tools/lsa", readOnly }));

it("a read-only viewer sees no lead status buttons, proposal buttons or reply box (ruling R10)", () => {
  const ro = html(true);
  for (const text of ["Mark booked", "Archive<", "Reopen", "Submit to Google", "Dismiss", "Send<"]) expect([text, ro.includes(text)]).toEqual([text, false]);
});

it("a viewer who may write sees them", () => {
  const rw = html(false);
  for (const text of ["Mark booked", "Reopen", "Submit to Google", "Dismiss"]) expect([text, rw.includes(text)]).toEqual([text, true]);
});
