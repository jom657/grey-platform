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
jest.mock("@/lib/reports/links", () => ({ issueReportLink, getReportLinkOwner, revokeReportLinkById }));
const addNote = jest.fn(async () => ({ id: "n1" }));
const deleteReportNoteFor = jest.fn(async () => true);
jest.mock("@/lib/reports/notes", () => ({ addReportNote: addNote, deleteReportNoteFor }));

import { createReportLink, addReportNote, deleteReportNote, revokeReportLink } from "../agency-workspace";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, preview: false });

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
});

describe("report link and note actions", () => {
  it("agency staff create a link for their own client, with the client's agency", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(createReportLink("cA", 30)).resolves.toEqual({ id: "l1", url: "https://x/r/tok" });
    expect(issueReportLink).toHaveBeenCalledWith("cA", "A", "u-A", expect.any(Date));
  });

  it("another agency's staff are refused for link and note", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    await expect(createReportLink("cA")).rejects.toThrow("Forbidden");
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

  it("a preview is read-only", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), preview: true });
    await expect(createReportLink("cA")).rejects.toThrow("Preview is read-only");
  });

  it("team scope: an admin with a portal-preview cookie can still write on the team pages; the portal stays read-only", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", agencyRole: "OWNER", preview: true, actorUserId: "admin" });
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await expect(createReportLink("cA", null)).rejects.toThrow("Preview is read-only");
    await expect(createReportLink("cA", null, "team")).resolves.toBeDefined();
    await expect(revokeReportLink("lA", "team")).resolves.toBeUndefined();
    await expect(addReportNote("cA", "2026-11", "hi", "team")).resolves.toEqual({ id: "n1" });
    await expect(deleteReportNote("nA", "team")).resolves.toBeUndefined();
    expect(portalAuth).toHaveBeenCalledTimes(1); // team scope never reads the portal session
  });

  it("team scope refuses agency staff and a team MEMBER", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(createReportLink("cA", null, "team")).rejects.toThrow("Forbidden");
    authFn.mockResolvedValue({ user: { id: "member" } });
    await expect(deleteReportNote("nA", "team")).rejects.toThrow("Forbidden");
    expect(issueReportLink).not.toHaveBeenCalled();
    expect(deleteReportNoteFor).not.toHaveBeenCalled();
  });

  it("a team MEMBER is refused, an active ADMIN is allowed", async () => {
    authFn.mockResolvedValue({ user: { id: "member" } });
    await expect(createReportLink("cA")).rejects.toThrow("Forbidden");
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await expect(createReportLink("cA")).resolves.toBeDefined();
  });

  it("expiry must be a positive integer up to 365", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    for (const bad of [0, -1, 1.5, 366]) await expect(createReportLink("cA", bad)).rejects.toThrow("Expiry");
    await expect(createReportLink("cA", null)).resolves.toBeDefined();
    expect(issueReportLink).toHaveBeenLastCalledWith("cA", "A", "u-A", null);
  });

  it("unknown client or link is Forbidden", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(createReportLink("nope")).rejects.toThrow("Forbidden");
    await expect(revokeReportLink("nope")).rejects.toThrow("Forbidden");
  });
});
