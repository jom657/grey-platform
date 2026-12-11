/**
 * @jest-environment node
 */
import { renderToStaticMarkup } from "react-dom/server";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const sendEmail = jest.fn();
jest.mock("@/lib/email", () => ({ sendEmail, TEAM_EMAIL: "team" }));
const platformSender = jest.fn();
jest.mock("@/lib/platform/sender", () => ({ platformSender }));
const getAgencyBrand = jest.fn();
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand }));
const lib = {
  INVITE_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  agencyOwnsInvite: jest.fn(),
  cancelAgencyInvite: jest.fn(),
  createAgencyInvite: jest.fn(),
  findAgencyUser: jest.fn(),
  listAgencyUsers: jest.fn(),
  removeAgencyUser: jest.fn(),
  resendAgencyInvite: jest.fn(),
  setAgencyOwner: jest.fn(),
};
jest.mock("@/lib/agencies/invites", () => lib);

import {
  cancelPortalAgencyInvite,
  emailPortalAgencyInvite,
  invitePortalAgencyUser,
  makePortalAgencyOwner,
  removePortalAgencyUser,
  resendPortalAgencyInvite,
} from "../portal-agency-users";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";

const staffB = { userId: "uB", agencyId: "agB", agencyRole: "OWNER", viewer: "agency", canWrite: true };
const member = { userId: "m1", agencyId: "agB", teamRole: "MEMBER", viewer: "team", canWrite: false };
const ENV = { ...process.env };

beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...ENV, PLATFORM_NAME: "Portal Co", OUTBOUND_MODE: "live" };
  portalAuth.mockResolvedValue(staffB);
  lib.findAgencyUser.mockResolvedValue({ id: "u1", name: "Nia", email: "nia@x.test", isActive: false });
  lib.resendAgencyInvite.mockResolvedValue({ ok: true, url: "https://app.test/join/tok", userId: "u1" });
  lib.createAgencyInvite.mockResolvedValue({ ok: true, url: "https://app.test/join/tok", userId: "u1" });
  sendEmail.mockResolvedValue({ success: true });
  platformSender.mockResolvedValue({ email: "grey" });
  getAgencyBrand.mockResolvedValue({ name: "Kogan Digital", logoUrl: null });
});
afterAll(() => {
  process.env = ENV;
});

describe("ownership: another agency's ids are Forbidden", () => {
  it("remove, resend, email and cancel refuse and touch nothing", async () => {
    lib.findAgencyUser.mockResolvedValue(null);
    lib.agencyOwnsInvite.mockResolvedValue(false);
    await expect(removePortalAgencyUser("agA-user")).resolves.toEqual({ ok: false, error: "Forbidden" });
    await expect(resendPortalAgencyInvite("agA-user")).resolves.toEqual({ ok: false, error: "Forbidden" });
    await expect(emailPortalAgencyInvite("agA-user")).resolves.toEqual({ ok: false, error: "Forbidden" });
    await expect(cancelPortalAgencyInvite("agA-invite")).resolves.toEqual({ ok: false, error: "Forbidden" });
    expect(lib.findAgencyUser).toHaveBeenCalledWith("agB", "agA-user");
    expect(lib.agencyOwnsInvite).toHaveBeenCalledWith("agB", "agA-invite");
    expect(lib.removeAgencyUser).not.toHaveBeenCalled();
    expect(lib.resendAgencyInvite).not.toHaveBeenCalled();
    expect(lib.cancelAgencyInvite).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("writes", () => {
  it("a team MEMBER is read-only for every write", async () => {
    portalAuth.mockResolvedValue(member);
    const ro = { ok: false, error: TEAM_READ_ONLY };
    await expect(invitePortalAgencyUser({ email: "a@b.co", name: "A" })).resolves.toEqual(ro);
    await expect(emailPortalAgencyInvite("u1")).resolves.toEqual(ro);
    await expect(resendPortalAgencyInvite("u1")).resolves.toEqual(ro);
    await expect(cancelPortalAgencyInvite("i1")).resolves.toEqual(ro);
    await expect(removePortalAgencyUser("u1")).resolves.toEqual(ro);
    expect(lib.createAgencyInvite).not.toHaveBeenCalled();
    expect(lib.removeAgencyUser).not.toHaveBeenCalled();
  });

  it("invite uses the session's agency, never one from the input", async () => {
    const r = await invitePortalAgencyUser({ email: "a@b.co", name: "A", agencyId: "agA" } as never);
    expect(r).toEqual({ ok: true, url: "https://app.test/join/tok", userId: "u1" });
    expect(lib.createAgencyInvite).toHaveBeenCalledWith("agB", { email: "a@b.co", name: "A" }, "uB");
  });

  it("remove goes through removeAgencyUser and passes its refusal through (last person)", async () => {
    lib.removeAgencyUser.mockResolvedValue({ ok: false, error: "You can't remove the last person on this team." });
    await expect(removePortalAgencyUser("u1")).resolves.toEqual({ ok: false, error: "You can't remove the last person on this team." });
    expect(lib.removeAgencyUser).toHaveBeenCalledWith("agB", "u1", "uB");
  });

  it("cancel and resend pass through for the agency's own", async () => {
    lib.agencyOwnsInvite.mockResolvedValue(true);
    lib.cancelAgencyInvite.mockResolvedValue({ ok: true });
    await expect(cancelPortalAgencyInvite("i1")).resolves.toEqual({ ok: true });
    await expect(resendPortalAgencyInvite("u1")).resolves.toEqual({ ok: true, url: "https://app.test/join/tok" });
  });
});

describe("emailPortalAgencyInvite", () => {
  it("with OUTBOUND_MODE=off returns the safe-mode message and leaves the copied invite alone", async () => {
    process.env.OUTBOUND_MODE = "off";
    const r = await emailPortalAgencyInvite("u1");
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("switched off") });
    expect(lib.resendAgencyInvite).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("with no platform sender connected touches nothing", async () => {
    platformSender.mockResolvedValue(null);
    const r = await emailPortalAgencyInvite("u1");
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("isn't set up") });
    expect(r).not.toHaveProperty("url");
    expect(lib.resendAgencyInvite).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sends team mail with the agency brand: no Magnet, no grey address", async () => {
    process.env.PLATFORM_GOOGLE_EMAIL = "info@team.marketing";
    const r = await emailPortalAgencyInvite("u1");
    expect(r).toEqual({ ok: true, url: "https://app.test/join/tok" });
    expect(lib.resendAgencyInvite).toHaveBeenCalledWith("agB", "u1", "uB");
    const args = sendEmail.mock.calls[0][0];
    expect(args.context).toBe("team");
    expect(args.to).toBe("nia@x.test");
    const html = renderToStaticMarkup(args.react);
    const all = `${html} ${args.subject}`;
    expect(all).toContain("Kogan Digital");
    expect(all).toContain("https://app.test/join/tok");
    expect(all).not.toMatch(/magnet/i);
    expect(all).not.toContain("info@team.marketing");
    expect(all).not.toContain("Portal Co");
  });

  it("a failed send still returns the new link (the old one is gone)", async () => {
    sendEmail.mockResolvedValue({ success: false, error: "x" });
    await expect(emailPortalAgencyInvite("u1")).resolves.toMatchObject({ ok: false, url: "https://app.test/join/tok" });
  });
});

describe("makePortalAgencyOwner", () => {
  it("refuses another agency's person and a read-only team MEMBER", async () => {
    lib.findAgencyUser.mockResolvedValue(null);
    await expect(makePortalAgencyOwner("agA-user")).resolves.toEqual({ ok: false, error: "Forbidden" });
    portalAuth.mockResolvedValue(member);
    await expect(makePortalAgencyOwner("u1")).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
    expect(lib.setAgencyOwner).not.toHaveBeenCalled();
  });

  it("hands ownership over in the session's agency", async () => {
    lib.setAgencyOwner.mockResolvedValue({ ok: true });
    await expect(makePortalAgencyOwner("u1")).resolves.toEqual({ ok: true });
    expect(lib.setAgencyOwner).toHaveBeenCalledWith("agB", "u1");
  });
});
