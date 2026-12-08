// Auth for the report link actions (mocked).
const clients: Record<string, { id: string; agencyId: string }> = { cA: { id: "cA", agencyId: "A" } };
const users: Record<string, { role: string; isActive: boolean }> = { admin: { role: "ADMIN", isActive: true }, member: { role: "MEMBER", isActive: true } };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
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
// Link "lA" belongs to agency A's client cA.
const getReportLinkOwner = jest.fn(async (id: string) => (id === "lA" ? { agencyId: "A", clientAccountId: "cA" } : null));
const revokeReportLinkById = jest.fn();
const currentReportLink = jest.fn(async (): Promise<{ id: string; url: string; createdAt: Date } | null> => null);
// The locked helpers in links.ts own "check, issue, end the others" (one transaction per client).
const ensureCurrentReportLink = jest.fn(async (): Promise<{ id: string; url: string; created: boolean }> => ({ id: "l1", url: "https://x/r/tok", created: true }));
const rotateReportLinkLocked = jest.fn(async () => ({ id: "l1", url: "https://x/r/tok" }));
jest.mock("@/lib/reports/links", () => ({ getReportLinkOwner, revokeReportLinkById, currentReportLink, ensureCurrentReportLink, rotateReportLinkLocked }));

import { getReportLinkUrl, rotateReportLink, revokeReportLink } from "../agency-workspace";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, viewer: "agency", canWrite: true });

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
  currentReportLink.mockResolvedValue(null);
});

describe("report link actions", () => {
  const existing = { id: "l0", url: "https://x/r/old", createdAt: new Date("2026-11-01") };

  it("getReportLinkUrl returns the existing link the locked helper found", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    ensureCurrentReportLink.mockResolvedValueOnce({ id: "l0", url: "https://x/r/old", created: false });
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: "https://x/r/old", created: false });
    expect(ensureCurrentReportLink).toHaveBeenCalledWith("A", "cA", "u-A");
  });

  it("getReportLinkUrl makes the first link through the locked helper (never issue + expire itself)", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: "https://x/r/tok", created: true });
    expect(ensureCurrentReportLink).toHaveBeenCalledWith("A", "cA", "u-A");
  });

  it("getReportLinkUrl for a team MEMBER with no link returns reason read-only and issues nothing", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), viewer: "team", teamRole: "MEMBER", canWrite: false });
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: null, reason: "read-only" });
    expect(ensureCurrentReportLink).not.toHaveBeenCalled();
    currentReportLink.mockResolvedValue(existing);
    await expect(getReportLinkUrl("cA")).resolves.toEqual({ url: "https://x/r/old", created: false });
  });

  it("rotateReportLink issues a new link and expires the rest", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(rotateReportLink("cA")).resolves.toEqual({ url: "https://x/r/tok" });
    expect(rotateReportLinkLocked).toHaveBeenCalledWith("A", "cA", "u-A");
  });

  it("rotateReportLink is read-only for a team MEMBER", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), viewer: "team", teamRole: "MEMBER", canWrite: false });
    await expect(rotateReportLink("cA")).rejects.toThrow("Only admins and managers can change this");
  });

  it("agency B gets Forbidden for agency A's client on getReportLinkUrl and rotateReportLink", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    currentReportLink.mockResolvedValue(existing);
    await expect(getReportLinkUrl("cA")).rejects.toThrow("Forbidden");
    await expect(rotateReportLink("cA")).rejects.toThrow("Forbidden");
    expect(ensureCurrentReportLink).not.toHaveBeenCalled();
    expect(rotateReportLinkLocked).not.toHaveBeenCalled();
  });

  it("agency B can't revoke agency A's link by id", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    await expect(revokeReportLink("lA")).rejects.toThrow("Forbidden");
    expect(revokeReportLinkById).not.toHaveBeenCalled();
  });

  it("agency A revokes its own link", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await revokeReportLink("lA");
    expect(revokeReportLinkById).toHaveBeenCalledWith("lA");
  });

  it("team scope: the team pages never read the portal session; the portal stays read-only for a MEMBER", async () => {
    portalAuth.mockResolvedValue({ agencyId: "A", viewer: "team", userId: "admin", teamRole: "MEMBER", canWrite: false });
    authFn.mockResolvedValue({ user: { id: "admin" } });
    await expect(rotateReportLink("cA")).rejects.toThrow("Only admins and managers can change this");
    await expect(rotateReportLink("cA", "team")).resolves.toBeDefined();
    await expect(getReportLinkUrl("cA", "team")).resolves.toBeDefined();
    await expect(revokeReportLink("lA", "team")).resolves.toBeUndefined();
    expect(portalAuth).toHaveBeenCalledTimes(1); // team scope never reads the portal session (the one call is the portal rotate above)
  });

  it("team scope refuses agency staff and a team MEMBER", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(getReportLinkUrl("cA", "team")).rejects.toThrow("Forbidden");
    authFn.mockResolvedValue({ user: { id: "member" } });
    await expect(revokeReportLink("lA", "team")).rejects.toThrow("Forbidden");
    expect(ensureCurrentReportLink).not.toHaveBeenCalled();
    expect(revokeReportLinkById).not.toHaveBeenCalled();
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
