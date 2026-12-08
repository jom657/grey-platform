// White-label: the monthly report email goes out as the client's agency, and another agency can't send it.
/* eslint-disable @typescript-eslint/no-require-imports, react/display-name, @typescript-eslint/no-unused-vars */
jest.mock("@react-email/components", () => {
  const React = require("react");
  const el = (tag: string) => ({ children }: { children?: unknown }) => React.createElement(tag, null, children);
  return { Body: el("div"), Container: el("div"), Head: el("div"), Hr: el("hr"), Html: el("div"), Img: el("img"), Link: el("a"), Preview: el("div"), Section: el("div"), Text: el("p"), Button: el("a") };
}, { virtual: true });

const clients: Record<string, { id: string; agencyId: string; contactEmail: string; ccEmails: string[] }> = {
  cA: { id: "cA", agencyId: "A", contactEmail: "a@client.test", ccEmails: [] },
};
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN", isActive: true })) },
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null) },
  },
}));
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: jest.fn(async () => null), agencyAuth: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ buildReportingLoginAuthUrl: jest.fn(), signReportingLoginState: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agency-workspace/load-add-clients", () => ({ computeRows: jest.fn(), loadAddClientsData: jest.fn() }));
jest.mock("@/lib/agency-workspace/create-and-link", () => ({ createAndLinkClients: jest.fn() }));
jest.mock("@/lib/reports/work-items", () => ({ addWorkItem: jest.fn(), deleteWorkItemFor: jest.fn(), setHidden: jest.fn(), setPlan: jest.fn() }));
jest.mock("@/lib/reports/goals", () => ({ normalizeGoalFields: jest.fn(), setGoals: jest.fn() }));
jest.mock("@/lib/reports/monthly/draft", () => ({ draftMonthlyReport: jest.fn() }));
jest.mock("@/lib/reports/monthly/snapshot", () => ({ buildSnapshot: jest.fn() }));

const mockSendEmail = jest.fn(async (..._a: unknown[]) => ({ success: true }));
jest.mock("@/lib/email", () => ({ sendEmail: (o: unknown) => mockSendEmail(o) }));
jest.mock("@/lib/platform/agency-brand", () => ({ brandForContext: async () => ({ name: "Bright Agency", logoUrl: null }) }));
jest.mock("@/lib/agencies/recipients", () => ({ findBlockedRecipients: async () => new Set() }));
jest.mock("@/lib/agencies/client-email-notice", () => ({ NO_REPLY_TO_REASON: "x" }));
const mockIssue = jest.fn(async (..._a: unknown[]) => ({ id: "newLink", url: "https://app.test/r/t" }));
jest.mock("@/lib/reports/links", () => ({
  issuePendingSendLink: (...a: unknown[]) => mockIssue(...a),
  activateSentLink: jest.fn(),
  revokeReportLinkById: jest.fn(),
  getReportLinkOwner: jest.fn(),
  currentReportLink: jest.fn(),
}));

jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: { findFirst: async ({ where }: { where: { id: string } }) => (clients[where.id]?.agencyId === agencyId ? clients[where.id] : null) },
    clientMonthlyReport: { findFirst: async ({ where }: { where: { id: string; clientAccountId: string } }) => (agencyId === "A" && where.id === "r1" && where.clientAccountId === "cA" ? { month: "2026-11" } : null) },
  }),
}));
const published = { id: "r1", clientAccountId: "cA", month: "2026-11", periodStart: "2026-11-01", periodEnd: "2026-11-30", status: "PUBLISHED", sentAt: null, content: { v: 1, headline: [], verdict: "", work: [] } };
const publish = jest.fn(async () => ({}));
const markSent = jest.fn(async () => undefined);
jest.mock("@/lib/reports/monthly/store", () => ({
  ReportConflictError: class extends Error {},
  getMonthlyReport: async () => published,
  saveDraftContent: jest.fn(),
  publish,
  unpublish: jest.fn(),
  markSent,
  claimSend: jest.fn(async () => true),
  releaseSend: jest.fn(),
}));

import { emailReport, publishAndEmailReport } from "../agency-workspace";

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(null);
});

describe("monthly report email: white label", () => {
  it("agency A's report email uses context clientAccountId of A's client and the agency's brand", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", userId: "uA", viewer: "agency", canWrite: true });
    await expect(emailReport("cA", "r1")).resolves.toEqual({ ok: true, to: ["a@client.test"] });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const sent = mockSendEmail.mock.calls[0][0] as { context: unknown; subject: string };
    expect(sent.context).toEqual({ clientAccountId: "cA" });
    expect(sent.context).not.toHaveProperty("kind");
    expect(sent.subject).toBe("Your November report from Bright Agency");
    expect(mockIssue).toHaveBeenCalledWith("cA", "A", "uA", expect.any(Date));
  });

  it("agency B cannot email agency A's report", async () => {
    portalAuth.mockResolvedValue({ agencyId: "B", userId: "uB", viewer: "agency", canWrite: true });
    await expect(emailReport("cA", "r1")).rejects.toThrow("Forbidden");
    await expect(publishAndEmailReport("cA", "r1")).rejects.toThrow("Forbidden");
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockIssue).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("a read-only team MEMBER cannot send", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false });
    await expect(emailReport("cA", "r1")).rejects.toThrow("Only admins and managers can change this");
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("publishAndEmailReport publishes then sends, and a refusal comes back instead of throwing", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", userId: "uA", viewer: "agency", canWrite: true });
    mockSendEmail.mockResolvedValueOnce({ success: false, noSender: true } as never);
    await expect(publishAndEmailReport("cA", "r1")).resolves.toEqual({ ok: false, reason: "Your agency's email isn't set up yet" });
    expect(publish).toHaveBeenCalledWith("A", "r1", "uA");
  });
});
