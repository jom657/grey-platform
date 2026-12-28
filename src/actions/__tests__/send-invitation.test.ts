/**
 * @jest-environment node
 *
 * Team invites: when the email doesn't go out, the admin sees why and nothing
 * is left behind that blocks inviting the same person again.
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "admin1" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    invitation: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  },
}));
jest.mock("@/lib/email", () => ({
  TEAM_EMAIL: "team",
  getAppUrl: () => "https://platform.test",
  sendEmail: jest.fn(),
}));
jest.mock("@/lib/email-templates", () => ({ UserInvitationEmail: jest.fn(() => null) }));
jest.mock("@/lib/onboarding/client-invite-email", () => ({ groupProjectsByAgency: jest.fn(), sendClientWelcomeEmail: jest.fn() }));

import prisma from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { resendInvitation, sendInvitation } from "@/actions/invitations";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const send = sendEmail as jest.Mock;
const invite = { email: "new@team.test", name: "New", role: "MANAGER" as const };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
  db.user.findUnique.mockImplementation(async ({ where }) => (where.id ? { role: "ADMIN", name: "Jom" } : null));
  db.invitation.findFirst.mockResolvedValue(null);
  db.invitation.create.mockResolvedValue({ id: "inv1", token: "tok1" });
  db.invitation.delete.mockResolvedValue({});
  db.invitation.findUnique.mockResolvedValue({ id: "inv1", token: "tok1", email: invite.email, name: "New", role: "MANAGER", usedAt: null });
});

afterEach(() => jest.restoreAllMocks());

describe("sendInvitation", () => {
  it("keeps the invite when the email goes out", async () => {
    send.mockResolvedValue({ success: true, id: "m1" });
    expect(await sendInvitation(invite)).toEqual({ success: true });
    expect(db.invitation.delete).not.toHaveBeenCalled();
  });

  it("reports the reason and removes the invite when the email fails", async () => {
    send.mockResolvedValue({ success: false, error: "Platform sender not connected" });
    expect(await sendInvitation(invite)).toEqual({ success: false, error: "Invitation not sent: Platform sender not connected" });
    expect(db.invitation.delete).toHaveBeenCalledWith({ where: { id: "inv1" } });
  });

  it("says sending is off and removes the invite when safe mode refuses the email", async () => {
    send.mockRejectedValue(new OutboundBlockedError("email", invite.email, "off"));
    expect(await sendInvitation(invite)).toEqual({
      success: false,
      error: "Invitation not sent: email sending is off for this address (safe mode)",
    });
    expect(db.invitation.delete).toHaveBeenCalledWith({ where: { id: "inv1" } });
  });

  it("tells the admin to cancel the invite when it couldn't be removed", async () => {
    send.mockResolvedValue({ success: false, error: "Gmail is down" });
    db.invitation.delete.mockRejectedValue(new Error("db"));
    expect(await sendInvitation(invite)).toEqual({
      success: false,
      error: "Invitation not sent: Gmail is down. Cancel it under Pending Invitations before trying again",
    });
  });
});

describe("resendInvitation", () => {
  it("extends the invite when the email goes out", async () => {
    send.mockResolvedValue({ success: true, id: "m1" });
    expect(await resendInvitation("inv1")).toEqual({ success: true });
    expect(db.invitation.update).toHaveBeenCalledWith({ where: { id: "inv1" }, data: { expiresAt: expect.any(Date) } });
  });

  it("reports the reason and leaves the invite as it was when the email fails", async () => {
    send.mockResolvedValue({ success: false, error: "Platform sender not connected" });
    expect(await resendInvitation("inv1")).toEqual({ success: false, error: "Invitation not sent: Platform sender not connected" });
    expect(db.invitation.update).not.toHaveBeenCalled();
    expect(db.invitation.delete).not.toHaveBeenCalled();
  });
});
