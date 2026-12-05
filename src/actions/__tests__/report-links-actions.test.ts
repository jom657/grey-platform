// Auth for the report link and note actions (mocked).
const clients: Record<string, { id: string; agencyId: string }> = { cA: { id: "cA", agencyId: "A" } };
const users: Record<string, { role: string; isActive: boolean }> = { admin: { role: "ADMIN", isActive: true }, member: { role: "MEMBER", isActive: true } };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null) },
    clientReportNote: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "nA" ? { id: "nA", clientAccountId: "cA", clientAccount: { agencyId: "A" } } : null,
      ),
    },
  },
}));
const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ buildReportingLoginAuthUrl: jest.fn(), signReportingLoginState: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agency-workspace/load-add-clients", () => ({ computeRows: jest.fn(), loadAddClientsData: jest.fn() }));
jest.mock("@/lib/agency-workspace/create-and-link", () => ({ createAndLinkClients: jest.fn() }));
const issueReportLink = jest.fn(async () => ({ id: "l1", url: "https://x/r/tok" }));
// Link "lA" belongs to agency A's client cA.
const getReportLinkOwner = jest.fn(async (id: string) => (id === "lA" ? { agencyId: "A", clientAccountId: "cA" } : null));
const revokeReportLinkById = jest.fn();
const currentReportLink = jest.fn(async (): Promise<{ id: string; url: string; createdAt: Date } | null> => null);
const expireOtherLinks = jest.fn(async () => 0);
jest.mock("@/lib/reports/links", () => ({ issueReportLink, getReportLinkOwner, revokeReportLinkById, currentReportLink, expireOtherLinks }));
const addNote = jest.fn(async () => ({ id: "n1" }));
const deleteReportNoteFor = jest.fn(async () => true);
jest.mock("@/lib/reports/notes", () => ({ addReportNote: addNote, deleteReportNoteFor }));

import { getReportLinkUrl, rotateReportLink, addReportNote, deleteReportNote, revokeReportLink } from "../agency-workspace";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, preview: false });

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
  currentReportLink.mockResolvedValue(null);
});

describe("report link and note actions", () => {
  const existing = { id: "l0", url: "https://x/r/old", createdAt: new Date("2026-11-01") };

  it("getReportLinkUrl returns the current link without issuing", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    currentReportLink.mockResolvedValue(existing);
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: "https://x/r/old", created: false });
    expect(issueReportLink).not.toHaveBeenCalled();
    expect(expireOtherLinks).not.toHaveBeenCalled();
  });

  it("getReportLinkUrl issues and expires others when none is current", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: "https://x/r/tok", created: true });
    expect(issueReportLink).toHaveBeenCalledWith("cA", "A", "u-A");
    expect(expireOtherLinks).toHaveBeenCalledWith("A", "cA", "l1");
  });

  it("getReportLinkUrl in preview with no link returns reason preview and issues nothing", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), preview: true });
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: null, reason: "preview" });
    expect(issueReportLink).not.toHaveBeenCalled();
    currentReportLink.mockResolvedValue(existing);
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: "https://x/r/old", created: false });
  });

  it("rotateReportLink issues a new link and expires the rest", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(rotateReportLink("cA")).resolves.toEqual({ url: "https://x/r/tok" });
    expect(issueReportLink).toHaveBeenCalledWith("cA", "A", "u-A");
    expect(expireOtherLinks).toHaveBeenCalledWith("A", "cA", "l1");
  });

  it("rotateReportLink is read-only in preview", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), preview: true });
    await expect(rotateReportLink("cA")).rejects.toThrow("Preview is read-only");
  });

  it("agency B gets Forbidden for agency A's client on getReportLinkUrl and rotateReportLink", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    currentReportLink.mockResolvedValue(existing);
    await expect(getReportLinkUrl("cA")).rejects.toThrow("Forbidden");
    await expect(rotateReportLink("cA")).rejects.toThrow("Forbidden");
    await expect(addReportNote("cA", "2026-11", "hi")).rejects.toThrow("Forbidden");
    expect(issueReportLink).not.toHaveBeenCalled();
    expect(addNote).not.toHaveBeenCalled();
  });

  it("agency B can't revoke agency A's link or delete A's note by id", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    await expect(revokeReportLink("lA")).rejects.toThrow("Forbidden");
    await expect(deleteReportNote("nA")).rejects.toThrow("Forbidden");
    expect(revokeReportLinkById).not.toHaveBeenCalled();
    expect(deleteReportNoteFor).not.toHaveBeenCalled();
  });

  it("agency A revokes its own link and deletes its own note, scoped to A", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await revokeReportLink("lA");
    await deleteReportNote("nA");
    expect(revokeReportLinkById).toHaveBeenCalledWith("lA");
    expect(deleteReportNoteFor).toHaveBeenCalledWith("A", "nA");
  });

  it("team scope: an admin with a portal-preview cookie can still write on the team pages; the portal stays read-only", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", agencyRole: "OWNER", preview: true, actorUserId: "admin" });
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await expect(rotateReportLink("cA")).rejects.toThrow("Preview is read-only");
    await expect(rotateReportLink("cA", "team")).resolves.toBeDefined();
    await expect(getReportLinkUrl("cA", "team")).resolves.toBeDefined();
    await expect(revokeReportLink("lA", "team")).resolves.toBeUndefined();
    await expect(addReportNote("cA", "2026-11", "hi", "team")).resolves.toEqual({ id: "n1" });
    await expect(deleteReportNote("nA", "team")).resolves.toBeUndefined();
    expect(portalAuth).toHaveBeenCalledTimes(1); // team scope never reads the portal session (the one call is the portal rotate above)
  });

  it("team scope refuses agency staff and a team MEMBER", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(getReportLinkUrl("cA", "team")).rejects.toThrow("Forbidden");
    authFn.mockResolvedValue({ user: { id: "member" } });
    await expect(deleteReportNote("nA", "team")).rejects.toThrow("Forbidden");
    expect(issueReportLink).not.toHaveBeenCalled();
    expect(deleteReportNoteFor).not.toHaveBeenCalled();
  });

  it("team MEMBER is Forbidden; ADMIN works with scope team", async () => {
    authFn.mockResolvedValue({ user: { id: "member" } });
    await expect(getReportLinkUrl("cA", "team")).rejects.toThrow("Forbidden");
    await expect(rotateReportLink("cA", "team")).rejects.toThrow("Forbidden");
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await expect(getReportLinkUrl("cA", "team")).resolves.toEqual({ url: "https://x/r/tok", created: true });
    await expect(rotateReportLink("cA", "team")).resolves.toEqual({ url: "https://x/r/tok" });
  });

  it("unknown client or link is Forbidden", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(getReportLinkUrl("nope")).rejects.toThrow("Forbidden");
    await expect(rotateReportLink("nope")).rejects.toThrow("Forbidden");
    await expect(revokeReportLink("nope")).rejects.toThrow("Forbidden");
  });
});
