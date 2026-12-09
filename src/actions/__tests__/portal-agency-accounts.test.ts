/**
 * @jest-environment node
 */
// Task 11: agencies manage their own connected accounts from the portal. The agency id is always the
// session's; the writes are the team's (src/lib/agencies/account-writes.ts).
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath }));
const saveCallrail = jest.fn(async () => ({ ok: true }));
const saveWhatsapp = jest.fn(async () => ({ ok: true }));
const disconnectService = jest.fn(async () => ({ ok: true }));
jest.mock("@/lib/agencies/account-writes", () => ({ saveCallrail, saveWhatsapp, disconnectService }));

import { disconnectPortalService, savePortalCallrail, savePortalWhatsapp } from "../portal-agency-accounts";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";

const staffA = { viewer: "agency", userId: "uA", agencyId: "agA", agencyRole: "STAFF", canWrite: true };
const staffB = { viewer: "agency", userId: "uB", agencyId: "agB", agencyRole: "OWNER", canWrite: true };
const admin = { viewer: "team", userId: "ad1", agencyId: "agB", teamRole: "ADMIN", canWrite: true };
const member = { viewer: "team", userId: "m1", agencyId: "agB", teamRole: "MEMBER", canWrite: false };

beforeEach(() => jest.clearAllMocks());

describe("disconnectPortalService", () => {
  it("disconnects the session's agency only (agency B, never agency A)", async () => {
    portalAuth.mockResolvedValue(staffB);
    await expect(disconnectPortalService("GOOGLE_GBP")).resolves.toEqual({ ok: true });
    expect(disconnectService).toHaveBeenCalledTimes(1);
    expect(disconnectService).toHaveBeenCalledWith("agB", "GOOGLE_GBP");

    portalAuth.mockResolvedValue(staffA);
    await disconnectPortalService("GOOGLE_GBP");
    expect(disconnectService).toHaveBeenLastCalledWith("agA", "GOOGLE_GBP");
  });

  it("refuses the LSA portal session for an agency viewer (team only)", async () => {
    portalAuth.mockResolvedValue(staffB);
    const r = await disconnectPortalService("LSA_PORTAL");
    expect(r.ok).toBe(false);
    expect(disconnectService).not.toHaveBeenCalled();
  });

  it("lets a team ADMIN in the portal disconnect the LSA portal session", async () => {
    portalAuth.mockResolvedValue(admin);
    await expect(disconnectPortalService("LSA_PORTAL")).resolves.toEqual({ ok: true });
    expect(disconnectService).toHaveBeenCalledWith("agB", "LSA_PORTAL");
  });

  it("revalidates only after a successful disconnect", async () => {
    portalAuth.mockResolvedValue(staffB);
    disconnectService.mockResolvedValueOnce({ ok: false, error: "x" } as never);
    await disconnectPortalService("CALLRAIL");
    expect(revalidatePath).not.toHaveBeenCalled();
    await disconnectPortalService("CALLRAIL");
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("refuses an unknown service", async () => {
    portalAuth.mockResolvedValue(staffB);
    const r = await disconnectPortalService("NOPE" as never);
    expect(r.ok).toBe(false);
    expect(disconnectService).not.toHaveBeenCalled();
  });
});

describe("saving keys", () => {
  it("CallRail and WhatsApp save for the session's agency", async () => {
    portalAuth.mockResolvedValue(staffB);
    await savePortalCallrail("key-123");
    expect(saveCallrail).toHaveBeenCalledWith("agB", "key-123");
    await savePortalWhatsapp("token-abc");
    expect(saveWhatsapp).toHaveBeenCalledWith("agB", "token-abc");
  });

  it("passes the helper's refusal through", async () => {
    portalAuth.mockResolvedValue(staffB);
    saveCallrail.mockResolvedValueOnce({ ok: false, error: "CallRail rejected this API key" } as never);
    await expect(savePortalCallrail("bad")).resolves.toEqual({ ok: false, error: "CallRail rejected this API key" });
  });
});

describe("a team MEMBER reads only", () => {
  it.each([
    ["savePortalCallrail", () => savePortalCallrail("k")],
    ["savePortalWhatsapp", () => savePortalWhatsapp("t")],
    ["disconnectPortalService", () => disconnectPortalService("GOOGLE_GBP")],
  ])("%s answers TEAM_READ_ONLY and writes nothing", async (_n, call) => {
    portalAuth.mockResolvedValue(member);
    await expect(call()).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
    expect(saveCallrail).not.toHaveBeenCalled();
    expect(saveWhatsapp).not.toHaveBeenCalled();
    expect(disconnectService).not.toHaveBeenCalled();
  });
});
