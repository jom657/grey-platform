// sendMonthlyReport with email, links, store and tenant data mocked.
// @react-email/components does not resolve in this worktree, so it is mocked with plain elements.
/* eslint-disable @typescript-eslint/no-require-imports, react/display-name, @typescript-eslint/no-unused-vars */
jest.mock("@react-email/components", () => {
  const React = require("react");
  const el = (tag: string) => ({ children, href, alt }: { children?: unknown; href?: string; alt?: string }) => React.createElement(tag, { href, alt }, children);
  return { Body: el("div"), Container: el("div"), Head: el("div"), Hr: el("hr"), Html: el("div"), Img: el("img"), Link: el("a"), Preview: el("div"), Section: el("div"), Text: el("p"), Button: el("a") };
}, { virtual: true });

import { OutboundBlockedError } from "@/lib/platform/outbound";

const mockSendEmail = jest.fn();
jest.mock("@/lib/email", () => ({ sendEmail: (o: unknown) => mockSendEmail(o) }));
jest.mock("@/lib/platform/agency-brand", () => ({ brandForContext: async () => ({ name: "Bright Agency", logoUrl: null }) }));
jest.mock("@/lib/agencies/client-email-notice", () => ({ NO_REPLY_TO_REASON: "Agency has no reply-to address for client email" }));

let client: { id: string; contactEmail: string | null; ccEmails: string[] } | null;
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: () => ({
    clientAccount: { findFirst: async () => client },
    clientMonthlyReport: { findFirst: async () => ({ month: "2026-11" }) },
  }),
}));

const mockIssue = jest.fn();
const mockExpire = jest.fn();
const mockRevoke = jest.fn();
jest.mock("@/lib/reports/links", () => ({
  issueReportLink: (...a: unknown[]) => mockIssue(...a),
  expireOtherLinks: (...a: unknown[]) => mockExpire(...a),
  revokeReportLinkById: (...a: unknown[]) => mockRevoke(...a),
}));

let report: { id: string; month: string; status: string; sentAt: string | null; content: unknown } | null;
const mockMarkSent = jest.fn();
const mockMarkErr = jest.fn();
jest.mock("../store", () => ({
  getMonthlyReport: async () => report,
  markSent: (...a: unknown[]) => mockMarkSent(...a),
  markSendError: (...a: unknown[]) => mockMarkErr(...a),
}));

import { refusalReason, sendMonthlyReport } from "../send";

const content = {
  v: 1,
  headline: [{ key: "calls", label: "Calls", value: 22, prev: 18, shown: true }, { key: "leads", label: "Leads", value: 3, prev: null, shown: false }],
  verdict: "More people called you.",
  work: [{ kind: "MANUAL", title: "Added a citation", url: null, doneOn: "2026-11-03", hidden: false }, { kind: "MANUAL", title: "Hidden thing", url: null, doneOn: "2026-11-03", hidden: true }],
};
const now = new Date("2026-12-06T10:00:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
  client = { id: "c1", contactEmail: "owner@client.test", ccEmails: ["cc@client.test"] };
  report = { id: "r1", month: "2026-11", status: "PUBLISHED", sentAt: null, content };
  mockIssue.mockResolvedValue({ id: "newLink", url: "https://app.test/r/tok" });
  mockSendEmail.mockResolvedValue({ success: true });
  delete process.env.OUTBOUND_MODE;
});

describe("sendMonthlyReport", () => {
  it("OUTBOUND_MODE=off refuses: no email, new link revoked, old link untouched, reason stored", async () => {
    // Mirrors sendEmail, which throws OutboundBlockedError first thing in safe mode.
    mockSendEmail.mockImplementation(async () => {
      throw new OutboundBlockedError("email", "owner@client.test", "off");
    });
    const res = await sendMonthlyReport("A", "c1", "r1", "u1", now);
    expect(res).toEqual({ ok: false, reason: "Email is off on this server" });
    expect(mockRevoke).toHaveBeenCalledWith("newLink", now);
    expect(mockExpire).not.toHaveBeenCalled();
    expect(mockMarkSent).not.toHaveBeenCalled();
    expect(mockMarkErr).toHaveBeenCalledWith("A", "r1", "Email is off on this server");
  });

  it("noSender revokes the new link and returns the setup copy", async () => {
    mockSendEmail.mockResolvedValue({ success: false, noSender: true, error: "No Gmail" });
    expect(await sendMonthlyReport("A", "c1", "r1", "u1", now)).toEqual({ ok: false, reason: "Your agency's email isn't set up yet" });
    expect(mockRevoke).toHaveBeenCalledWith("newLink", now);
    expect(mockExpire).not.toHaveBeenCalled();
  });

  it("success expires the old links with 30 days and records sentTo", async () => {
    const res = await sendMonthlyReport("A", "c1", "r1", "u1", now);
    expect(res).toEqual({ ok: true, to: ["owner@client.test", "cc@client.test"] });
    expect(mockExpire).toHaveBeenCalledWith("A", "c1", "newLink", now);
    expect(mockMarkSent).toHaveBeenCalledWith("A", "r1", ["owner@client.test", "cc@client.test"]);
    expect(mockRevoke).not.toHaveBeenCalled();
    const sent = mockSendEmail.mock.calls[0][0];
    expect(sent.context).toEqual({ clientAccountId: "c1" });
    expect(sent.subject).toBe("Your November report from Bright Agency");
    expect(sent.to).toBe("owner@client.test");
    expect(sent.cc).toEqual(["cc@client.test"]);
    expect(sent.text).toContain("https://app.test/r/tok");
    expect(sent.text).toContain("Calls: 22");
    expect(sent.text).not.toContain("Leads");
    expect(sent.text).not.toContain("Hidden thing");
  });

  it("missing contactEmail sends nothing and issues no link", async () => {
    client = { id: "c1", contactEmail: "  ", ccEmails: [] };
    expect(await sendMonthlyReport("A", "c1", "r1", "u1", now)).toEqual({ ok: false, reason: "Add the client's email on the Clients page" });
    expect(mockIssue).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("a sent report cannot be sent again", async () => {
    report = { ...report!, sentAt: "2026-12-05T00:00:00.000Z" };
    const res = await sendMonthlyReport("A", "c1", "r1", "u1", now);
    expect(res.ok).toBe(false);
    expect(mockIssue).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("a draft is not sent", async () => {
    report = { ...report!, status: "DRAFT" };
    expect(await sendMonthlyReport("A", "c1", "r1", "u1", now)).toEqual({ ok: false, reason: "Publish the report first" });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("an unexpected sendEmail failure revokes the link and says so", async () => {
    mockSendEmail.mockResolvedValue({ success: false, error: "Gmail 500" });
    expect(await sendMonthlyReport("A", "c1", "r1", "u1", now)).toEqual({ ok: false, reason: "Couldn't send the email" });
    expect(mockRevoke).toHaveBeenCalled();
  });

  it("a failure recording the send after the email went out still reports success", async () => {
    mockMarkSent.mockRejectedValueOnce(new Error("db down"));
    jest.spyOn(console, "error").mockImplementationOnce(() => undefined);
    expect((await sendMonthlyReport("A", "c1", "r1", "u1", now)).ok).toBe(true);
  });
});

describe("refusalReason", () => {
  it("maps each refusal to its copy", () => {
    expect(refusalReason({ error: "Client email for this agency starts on 2026-12-12T00:00:00.000Z" })).toBe("Your agency's email starts on Dec 12");
    expect(refusalReason({ blocked: true })).toBe("This email address can't receive this agency's mail");
    expect(refusalReason({ error: "Agency has no reply-to address for client email" })).toBe("Your agency's email isn't set up yet");
    expect(refusalReason({ error: "whatever" })).toBe("Couldn't send the email");
  });
});
