/**
 * @jest-environment node
 *
 * Task E2: inviteClient sends one welcome per agency (projects of two agencies
 * never share a sender or brand), and the portal link names the agency so the
 * sign-in page carries its brand.
 */
jest.mock("@/lib/email", () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
  getAppUrl: () => "https://app.test",
}));
jest.mock("@/lib/platform/agency-brand", () => ({ brandForContext: jest.fn(async () => ({ name: "Bravo Digital", logoUrl: null })) }));
jest.mock("@/lib/platform/sender", () => ({ agencyIdForContext: jest.fn(async () => "E2_agency_bravo") }));

import { sendEmail } from "@/lib/email";
import { groupProjectsByAgency, sendClientWelcomeEmail } from "../client-invite-email";

it("groups projects by agency, keeping the caller's order", () => {
  const ps = [
    { id: "a", agencyId: "agency_magnet" },
    { id: "b", agencyId: "E2_agency_bravo" },
    { id: "c", agencyId: "agency_magnet" },
  ];
  expect(groupProjectsByAgency(ps).map((g) => g.map((p) => p.id))).toEqual([["a", "c"], ["b"]]);
});

it("the welcome is in the agency's name and its link names the agency", async () => {
  await sendClientWelcomeEmail({ email: "owner@bravo-client.test", projectNames: ["Acme"], context: { projectId: "E2_project_bravo" } });
  const call = (sendEmail as jest.Mock).mock.calls[0][0];
  expect(call.subject).toBe("Welcome to Bravo Digital — your client portal");
  expect(call.context).toEqual({ projectId: "E2_project_bravo" });
  expect(call.react.props.children).toBeDefined();
  expect(JSON.stringify(call.react.props)).toContain("agency=E2_agency_bravo");
});
