// Auth and ownership for the client page's work items, plan and hide toggles (mocked).
const clients: Record<string, { id: string; agencyId: string }> = { cA: { id: "cA", agencyId: "A" }, cA2: { id: "cA2", agencyId: "A" } };
const users: Record<string, { role: string; isActive: boolean }> = { admin: { role: "ADMIN", isActive: true } };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null) },
    clientWorkItem: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "wA" ? { id: "wA", clientAccountId: "cA", clientAccount: { agencyId: "A" } } : null,
      ),
    },
  },
}));
const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ buildReportingLoginAuthUrl: jest.fn(), signReportingLoginState: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const agencyHasTasks = jest.fn(async () => true);
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks }));
jest.mock("@/lib/agency-workspace/load-add-clients", () => ({ computeRows: jest.fn(), loadAddClientsData: jest.fn() }));
jest.mock("@/lib/agency-workspace/create-and-link", () => ({ createAndLinkClients: jest.fn() }));
jest.mock("@/lib/reports/links", () => ({ issueReportLink: jest.fn(), getReportLinkOwner: jest.fn(), revokeReportLinkById: jest.fn() }));

const realWork = jest.requireActual("@/lib/reports/work-items") as typeof import("@/lib/reports/work-items");
const addWork = jest.fn(async () => ({ id: "w1" }));
const deleteWorkItemFor = jest.fn(async () => true);
const setPlan = jest.fn(async () => undefined);
const setHidden = jest.fn(async () => undefined);
jest.mock("@/lib/reports/work-items", () => ({
  ...jest.requireActual("@/lib/reports/work-items"),
  addWorkItem: addWork,
  deleteWorkItemFor,
  setPlan,
  setHidden,
}));

// Rows each agency-A client owns, per model.
const owned: Record<string, { id: string; clientAccountId: string }[]> = {
  blogPost: [{ id: "bp1", clientAccountId: "cA" }],
  gbpPost: [],
  gbpReviewRecord: [],
  seoFix: [],
  photoCandidate: [],
  task: [{ id: "t1", clientAccountId: "cA" }],
};
const workItemCreate = jest.fn(async () => ({ id: "wNew" }));
const finder = (model: string) =>
  jest.fn(async ({ where }: { where: { id: string; clientAccountId: string } }) =>
    (owned[model] ?? []).find((r) => r.id === where.id && r.clientAccountId === where.clientAccountId) ?? null,
  );
const socialFind = jest.fn(async () => null);
// Client-project tasks: where.project.clientAccountId is the owner check (any sub-project).
const taskFind = jest.fn(async ({ where }: { where: { id: string; project: { clientAccountId: string } } }) =>
  (owned.task ?? []).find((r) => r.id === where.id && r.clientAccountId === where.project.clientAccountId) ?? null,
);
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: () => ({
    blogPost: { findFirst: finder("blogPost") },
    gbpPost: { findFirst: finder("gbpPost") },
    gbpReviewRecord: { findFirst: finder("gbpReviewRecord") },
    seoFix: { findFirst: finder("seoFix") },
    photoCandidate: { findFirst: finder("photoCandidate") },
    task: { findFirst: taskFind },
    socialPost: { findFirst: socialFind },
    clientAccount: { findFirst: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id })) },
    clientWorkItem: { create: workItemCreate },
  }),
}));

import { revalidatePath } from "next/cache";
import { addWorkItem, deleteWorkItem, saveClientPlan, setWorkItemHidden } from "../agency-workspace";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, viewer: "agency", canWrite: true });
// Today, so the real write path (this month or last month only) accepts it whenever the test runs.
const item = { doneOn: new Date().toISOString().slice(0, 10), title: "Fixed schema" };

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
});

describe("client page work actions", () => {
  it("agency staff add, plan and hide for their own client, with the client's agency", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(addWorkItem("cA", item)).resolves.toEqual({ id: "w1" });
    expect(addWork).toHaveBeenCalledWith("A", "cA", expect.objectContaining({ title: "Fixed schema" }), "u-A");
    await saveClientPlan("cA", "Next: blog");
    expect(setPlan).toHaveBeenCalledWith("A", "cA", "Next: blog", "u-A");
    await setWorkItemHidden("cA", "BLOG_POST", "bp1", true);
    expect(setHidden).toHaveBeenCalledWith("A", "cA", "BLOG_POST", "bp1", true, "u-A");
    await deleteWorkItem("wA");
    expect(deleteWorkItemFor).toHaveBeenCalledWith("A", "wA");
  });

  it("another agency's staff are refused and nothing is written", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    await expect(addWorkItem("cA", item)).rejects.toThrow("Forbidden");
    await expect(deleteWorkItem("wA")).rejects.toThrow("Forbidden");
    await expect(saveClientPlan("cA", "x")).rejects.toThrow("Forbidden");
    await expect(setWorkItemHidden("cA", "BLOG_POST", "bp1", true)).rejects.toThrow("Forbidden");
    expect(addWork).not.toHaveBeenCalled();
    expect(deleteWorkItemFor).not.toHaveBeenCalled();
    expect(setPlan).not.toHaveBeenCalled();
    expect(setHidden).not.toHaveBeenCalled();
  });

  it("a ref that isn't this client's is Forbidden, whatever the kind", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(setWorkItemHidden("cA2", "BLOG_POST", "bp1", true)).rejects.toThrow("Forbidden");
    await expect(setWorkItemHidden("cA", "GBP_POST", "bp1", true)).rejects.toThrow("Forbidden");
    await expect(setWorkItemHidden("cA", "SOCIAL_POST", "bp1", true)).rejects.toThrow("Forbidden");
    await expect(setWorkItemHidden("cA", "PHOTO", "nope", false)).rejects.toThrow("Forbidden");
    expect(setHidden).not.toHaveBeenCalled();
  });

  it("a task ref must be a task of this client's project (any sub-project)", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await setWorkItemHidden("cA", "TASK", "t1", true);
    expect(setHidden).toHaveBeenCalledWith("A", "cA", "TASK", "t1", true, "u-A");
    setHidden.mockClear();
    await expect(setWorkItemHidden("cA", "TASK", "foreignTask", true)).rejects.toThrow("Forbidden");
    await expect(setWorkItemHidden("cA2", "TASK", "t1", true)).rejects.toThrow("Forbidden");
    expect(setHidden).not.toHaveBeenCalled();
  });

  it("hiding a task is refused when the agency's tasks feature is off", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    agencyHasTasks.mockResolvedValueOnce(false);
    await expect(setWorkItemHidden("cA", "TASK", "t1", true)).rejects.toThrow("Forbidden");
    expect(setHidden).not.toHaveBeenCalled();
    // Other kinds don't need the tasks feature.
    agencyHasTasks.mockResolvedValue(false);
    await setWorkItemHidden("cA", "BLOG_POST", "bp1", true);
    expect(setHidden).toHaveBeenCalledTimes(1);
    agencyHasTasks.mockResolvedValue(true);
  });

  it("a read-only team MEMBER is refused", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), viewer: "team", teamRole: "MEMBER", canWrite: false });
    await expect(addWorkItem("cA", item)).rejects.toThrow("Only admins and managers can change this");
    await expect(saveClientPlan("cA", "x")).rejects.toThrow("Only admins and managers can change this");
    await expect(deleteWorkItem("wA")).rejects.toThrow("Only admins and managers can change this");
    await expect(setWorkItemHidden("cA", "BLOG_POST", "bp1", true)).rejects.toThrow("Only admins and managers can change this");
    expect(addWork).not.toHaveBeenCalled();
    expect(deleteWorkItemFor).not.toHaveBeenCalled();
  });

  it("team scope: an active ADMIN succeeds, agency staff are refused", async () => {
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await expect(addWorkItem("cA", item, "team")).resolves.toEqual({ id: "w1" });
    await expect(setWorkItemHidden("cA", "BLOG_POST", "bp1", true, "team")).resolves.toBeUndefined();
    authFn.mockResolvedValue(null);
    portalAuth.mockResolvedValue(staff("A"));
    await expect(saveClientPlan("cA", "x", "team")).rejects.toThrow("Forbidden");
  });

  it("a javascript: link is refused by the real write path and nothing is created", async () => {
    addWork.mockImplementationOnce(((...args: unknown[]) => realWork.addWorkItem(...(args as Parameters<typeof realWork.addWorkItem>))) as never);
    portalAuth.mockResolvedValue(staff("A"));
    await expect(addWorkItem("cA", { ...item, url: "javascript:alert(1)" })).rejects.toThrow("Links must start with http:// or https://");
    expect(workItemCreate).not.toHaveBeenCalled();
    addWork.mockImplementationOnce(((...args: unknown[]) => realWork.addWorkItem(...(args as Parameters<typeof realWork.addWorkItem>))) as never);
    await expect(addWorkItem("cA", { ...item, url: "https://ok.example/x" })).resolves.toEqual({ id: "wNew" });
    expect(workItemCreate).toHaveBeenCalledTimes(1);
  });

  it("the real write path refuses a date outside this month and last month, and creates nothing", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    const now = new Date();
    const old = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 15)).toISOString().slice(0, 10);
    const future = new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
    for (const doneOn of [old, future]) {
      addWork.mockImplementationOnce(((...args: unknown[]) => realWork.addWorkItem(...(args as Parameters<typeof realWork.addWorkItem>))) as never);
      await expect(addWorkItem("cA", { ...item, doneOn })).rejects.toThrow();
    }
    expect(workItemCreate).not.toHaveBeenCalled();
  });

  it("team scope acts through the item's and client's own agency", async () => {
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await deleteWorkItem("wA", "team");
    expect(deleteWorkItemFor).toHaveBeenCalledWith("A", "wA");
    await saveClientPlan("cA", "x", "team");
    expect(setPlan).toHaveBeenCalledWith("A", "cA", "x", "admin");
    expect(revalidatePath).not.toHaveBeenCalledWith("/admin/agencies/A/clients/cA");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/cA");
  });
});
