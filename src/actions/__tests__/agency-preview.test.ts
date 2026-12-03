// Starting and stopping "Preview as agency": ADMIN only (checked server-side
// from the database role), each start and stop written to AgencyPreviewAudit,
// and a short-lived signed httpOnly cookie bound to the admin.
const mockAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: mockAuth }));

const userFindUnique = jest.fn();
const agencyFindUnique = jest.fn();
const auditCreate = jest.fn();
jest.mock("@/lib/prisma", () => {
  const m = {
    user: { findUnique: (...a: unknown[]) => userFindUnique(...a) },
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) },
    agencyPreviewAudit: { create: (...a: unknown[]) => auditCreate(...a) },
  };
  return { __esModule: true, default: m, prisma: m };
});

const cookieSet = jest.fn();
const cookieGet = jest.fn();
const cookieDelete = jest.fn();
jest.mock("next/headers", () => ({ cookies: jest.fn(async () => ({ set: cookieSet, get: cookieGet, delete: cookieDelete })) }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

import { startAgencyPreview, stopAgencyPreview } from "../agency-preview";
import { PREVIEW_COOKIE, signPreviewToken, verifyPreviewToken } from "@/lib/agencies/preview-token";

const session = (id: string, role: string) => ({ user: { id, role }, expires: "2099-01-01" });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret";
  agencyFindUnique.mockResolvedValue({ id: "agA" });
  auditCreate.mockResolvedValue({});
});

describe("startAgencyPreview", () => {
  it.each(["MANAGER", "MEMBER", "CLIENT"])("a %s can't start a preview: no cookie, no audit", async (role) => {
    mockAuth.mockResolvedValue(session("u1", role));
    userFindUnique.mockResolvedValue({ role, isActive: true });
    await expect(startAgencyPreview("agA")).resolves.toEqual({ ok: false, error: expect.any(String) });
    expect(cookieSet).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("a JWT that says ADMIN isn't enough: the database role decides", async () => {
    mockAuth.mockResolvedValue(session("u1", "ADMIN"));
    userFindUnique.mockResolvedValue({ role: "MANAGER", isActive: true });
    await expect(startAgencyPreview("agA")).resolves.toMatchObject({ ok: false });
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("signed out (or an agency user, for whom auth() is null) can't start a preview", async () => {
    mockAuth.mockResolvedValue(null);
    await expect(startAgencyPreview("agA")).resolves.toMatchObject({ ok: false });
    expect(cookieSet).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("an unknown agency is refused", async () => {
    mockAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ role: "ADMIN", isActive: true });
    agencyFindUnique.mockResolvedValue(null);
    await expect(startAgencyPreview("nope")).resolves.toEqual({ ok: false, error: "Agency not found" });
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("an ADMIN starts it: audit START, signed 60-minute httpOnly cookie, redirect to /portal", async () => {
    mockAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ role: "ADMIN", isActive: true });
    await expect(startAgencyPreview("agA")).rejects.toThrow("redirect:/portal");
    expect(auditCreate).toHaveBeenCalledWith({ data: { agencyId: "agA", adminUserId: "admin1", event: "START" } });
    expect(cookieSet).toHaveBeenCalledTimes(1);
    const [name, value, opts] = cookieSet.mock.calls[0];
    expect(name).toBe(PREVIEW_COOKIE);
    expect(verifyPreviewToken(value)).toMatchObject({ agencyId: "agA", adminUserId: "admin1" });
    expect(opts).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 3600, secure: false });
  });
});

describe("stopAgencyPreview", () => {
  it("clears the cookie, writes audit STOP and returns to the agency page", async () => {
    mockAuth.mockResolvedValue(session("admin1", "ADMIN"));
    cookieGet.mockReturnValue({ value: signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }) });
    await expect(stopAgencyPreview()).rejects.toThrow("redirect:/admin/agencies/agA");
    expect(cookieDelete).toHaveBeenCalledWith(expect.objectContaining({ name: PREVIEW_COOKIE }));
    expect(auditCreate).toHaveBeenCalledWith({ data: { agencyId: "agA", adminUserId: "admin1", event: "STOP" } });
  });

  it("logs the stop of an expired preview too", async () => {
    mockAuth.mockResolvedValue(session("admin1", "ADMIN"));
    cookieGet.mockReturnValue({ value: signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, Date.now() - 2 * 3_600_000) });
    await expect(stopAgencyPreview()).rejects.toThrow("redirect:/admin/agencies/agA");
    expect(auditCreate).toHaveBeenCalledWith({ data: { agencyId: "agA", adminUserId: "admin1", event: "STOP" } });
  });

  it("another session's or a forged cookie is cleared but logs nothing", async () => {
    mockAuth.mockResolvedValue(session("admin2", "ADMIN"));
    cookieGet.mockReturnValue({ value: signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }) });
    await expect(stopAgencyPreview()).rejects.toThrow("redirect:/admin/agencies");
    cookieGet.mockReturnValue({ value: "forged.value" });
    await expect(stopAgencyPreview()).rejects.toThrow("redirect:/admin/agencies");
    expect(cookieDelete).toHaveBeenCalledTimes(2);
    expect(auditCreate).not.toHaveBeenCalled();
  });
});
