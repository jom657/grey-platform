// Auth, ownership and behaviour of the monthly report actions (storage, snapshot and AI mocked).
const clients: Record<string, { id: string; agencyId: string }> = { cA: { id: "cA", agencyId: "A" } };
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN", isActive: true })) },
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null) },
  },
}));
const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ buildReportingLoginAuthUrl: jest.fn(), signReportingLoginState: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agency-workspace/load-add-clients", () => ({ computeRows: jest.fn(), loadAddClientsData: jest.fn() }));
jest.mock("@/lib/agency-workspace/create-and-link", () => ({ createAndLinkClients: jest.fn() }));
jest.mock("@/lib/reports/links", () => ({ issueReportLink: jest.fn(), getReportLinkOwner: jest.fn(), revokeReportLinkById: jest.fn() }));
jest.mock("@/lib/reports/notes", () => ({ addReportNote: jest.fn(), deleteReportNoteFor: jest.fn() }));
jest.mock("@/lib/reports/work-items", () => ({ addWorkItem: jest.fn(), deleteWorkItemFor: jest.fn(), setHidden: jest.fn(), setPlan: jest.fn() }));
jest.mock("@/lib/reports/goals", () => ({ normalizeGoalFields: jest.fn(), setGoals: jest.fn() }));

// Reports: r1 belongs to cA (agency A).
const reportRows: Record<string, { id: string; clientAccountId: string; month: string }> = { r1: { id: "r1", clientAccountId: "cA", month: "2026-11" } };
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: () => ({
    clientMonthlyReport: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; clientAccountId: string } }) => {
        const r = reportRows[where.id];
        return r && r.clientAccountId === where.clientAccountId ? r : null;
      }),
    },
  }),
}));

const content = {
  v: 1 as const,
  headline: [
    { key: "calls" as const, label: "Phone calls", value: 5, prev: 3, shown: false },
    { key: "leads" as const, label: "Leads", value: 2, prev: null, shown: true },
  ],
  verdict: "Good month",
  summary: "We did things",
  improved: ["Calls are up"],
  work: [
    { kind: "BLOG_POST" as const, title: "Post A", url: "https://x.test/a", doneOn: "2026-11-03", hidden: true },
    { kind: "SEO_FIX" as const, title: "Fix B", url: null, doneOn: "2026-11-04", hidden: false },
    { kind: "MANUAL" as const, title: "Called supplier", url: null, doneOn: "2026-11-05", hidden: false },
  ],
  comingUp: "More posts",
  note: "Hi",
  goals: null,
};
let status: "DRAFT" | "PUBLISHED" = "DRAFT";
const getMonthlyReport = jest.fn(async () => ({ id: "r1", clientAccountId: "cA", month: "2026-11", periodStart: "2026-11-01", periodEnd: "2026-11-30", status, content, updatedAt: "2026-12-01T00:00:00.000Z" }));
const saveDraftContent = jest.fn(async (..._a: unknown[]) => ({ updatedAt: "2026-12-02T00:00:00.000Z" }));
const publish = jest.fn(async () => ({}));
const unpublish = jest.fn(async () => ({}));
jest.mock("@/lib/reports/monthly/store", () => ({
  ReportConflictError: class ReportConflictError extends Error {},
  getMonthlyReport,
  saveDraftContent,
  publish,
  unpublish,
}));
const draftMonthlyReport = jest.fn(async () => ({ id: "r1", aiError: null }));
jest.mock("@/lib/reports/monthly/draft", () => ({ draftMonthlyReport }));
const buildSnapshot = jest.fn();
jest.mock("@/lib/reports/monthly/snapshot", () => ({ buildSnapshot }));

import { revalidatePath } from "next/cache";
import { draftReport, publishReport, refreshReportNumbers, saveReport, unpublishReport } from "../agency-workspace";
import { ReportConflictError } from "@/lib/reports/monthly/store";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, preview: false });
const all = (scope: "portal" | "team" = "portal") => [
  () => draftReport("cA", "2026-11", undefined, scope),
  () => saveReport("cA", "r1", {}, "x", scope),
  () => refreshReportNumbers("cA", "r1", scope),
  () => publishReport("cA", "r1", scope),
  () => unpublishReport("cA", "r1", scope),
];

beforeEach(() => {
  jest.clearAllMocks();
  status = "DRAFT";
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
});

describe("monthly report actions", () => {
  it("agency B gets Forbidden on every action for agency A's client", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    for (const run of all()) await expect(run()).rejects.toThrow("Forbidden");
    expect(draftMonthlyReport).not.toHaveBeenCalled();
    expect(saveDraftContent).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(unpublish).not.toHaveBeenCalled();
  });

  it("a report id from another client is Forbidden even for the right agency", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    reportRows.rOther = { id: "rOther", clientAccountId: "cZ", month: "2026-11" };
    await expect(publishReport("cA", "rOther")).rejects.toThrow("Forbidden");
    await expect(saveReport("cA", "nope", {}, "x")).rejects.toThrow("Forbidden");
    expect(publish).not.toHaveBeenCalled();
  });

  it("preview gets Preview is read-only", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", userId: "u", preview: true, actorUserId: "admin1" });
    for (const run of all()) await expect(run()).rejects.toThrow("Preview is read-only");
  });

  it("the agency's own staff can draft and publish, and the pages revalidate", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(draftReport("cA", "2026-11")).resolves.toEqual({ id: "r1", aiError: null });
    expect(draftMonthlyReport).toHaveBeenCalledWith("A", "cA", "2026-11", { period: undefined, userId: "u-A" });
    await publishReport("cA", "r1");
    expect(publish).toHaveBeenCalledWith("A", "r1", "u-A");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/cA");
  });

  it("saveReport maps ReportConflictError to the reload copy", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    saveDraftContent.mockRejectedValueOnce(new ReportConflictError());
    await expect(saveReport("cA", "r1", { verdict: "New" }, "stale")).rejects.toThrow("This report changed. Reload to see the latest.");
    await expect(saveReport("cA", "r1", { verdict: "New" }, "2026-12-01T00:00:00.000Z")).resolves.toEqual({ updatedAt: "2026-12-02T00:00:00.000Z" });
    expect((saveDraftContent.mock.calls[1][2] as typeof content).verdict).toBe("New");
  });

  it("refreshReportNumbers keeps the verdict and hidden flags", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    buildSnapshot.mockResolvedValue({
      headline: [
        { key: "calls", label: "Phone calls", value: 9, prev: 5, shown: true },
        { key: "leads", label: "Leads", value: 4, prev: null, shown: true },
      ],
      work: [
        { kind: "BLOG_POST", title: "Post A", url: "https://x.test/a", doneOn: "2026-11-03", hidden: false },
        { kind: "SEO_FIX", title: "Fix B", url: null, doneOn: "2026-11-04", hidden: false },
        { kind: "GBP_POST", title: "New C", url: null, doneOn: "2026-11-06", hidden: false },
      ],
      goals: null,
    });
    await refreshReportNumbers("cA", "r1");
    expect(buildSnapshot).toHaveBeenCalledWith("A", "cA", { start: "2026-11-01", end: "2026-11-30" });
    const [, , saved, , expected] = saveDraftContent.mock.calls[0] as [string, string, typeof content, string, string];
    expect(expected).toBe("2026-12-01T00:00:00.000Z");
    expect(saved.verdict).toBe("Good month");
    expect(saved.comingUp).toBe("More posts");
    expect(saved.headline.map((h) => [h.key, h.value, h.shown])).toEqual([["calls", 9, false], ["leads", 4, true]]);
    expect(saved.work.map((w) => [w.title, w.hidden])).toEqual([["Post A", true], ["Fix B", false], ["New C", false], ["Called supplier", false]]);
  });

  it("refreshReportNumbers refuses a published report", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    status = "PUBLISHED";
    await expect(refreshReportNumbers("cA", "r1")).rejects.toThrow("Unpublish first");
    expect(saveDraftContent).not.toHaveBeenCalled();
  });

  it("unpublishReport refuses a sent report", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    unpublish.mockRejectedValueOnce(new Error("This report can't be unpublished: it is not published or was already emailed to the client"));
    await expect(unpublishReport("cA", "r1")).rejects.toThrow("already emailed");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
