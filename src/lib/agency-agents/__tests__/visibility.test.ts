jest.mock("@/lib/auth", () => ({ portalAuth: jest.fn() }));

import { portalAuth, type PortalContext } from "@/lib/auth";
import { requireTeamChatWrite } from "@/lib/portal/write-guard";
import { accessFor, canWriteInChat, liveTeamWork, runSees, visibleInChat, visibleWork } from "../visibility";

const agency: PortalContext = { viewer: "agency", userId: "u1", agencyId: "a1", agencyRole: "OWNER", canWrite: true };
const staff: PortalContext = { viewer: "agency", userId: "u1", agencyId: "a1", agencyRole: "STAFF", canWrite: true };
const team = (teamRole: "ADMIN" | "MANAGER" | "MEMBER", canWrite: boolean): PortalContext => ({
  viewer: "team", userId: "t1", agencyId: "a1", teamRole, canWrite,
});
const admin = team("ADMIN", true);
const manager = team("MANAGER", true);
const member = team("MEMBER", false);
const unknown = { viewer: "mystery", userId: "x", agencyId: "a1", canWrite: true } as unknown as PortalContext;

describe("visibility", () => {
  it("accessFor: agency viewer AGENCY, team viewer TEAM", () => {
    expect(accessFor(agency)).toBe("AGENCY");
    expect(accessFor(admin)).toBe("TEAM");
    expect(accessFor(member)).toBe("TEAM");
  });
  it("visibleWork: agency sees AGENCY only, team sees everything", () => {
    expect(visibleWork(agency)).toEqual({ access: "AGENCY" });
    expect(visibleWork(admin)).toEqual({});
    expect(visibleWork(manager)).toEqual({});
    expect(visibleWork(member)).toEqual({});
  });
  it("visibleInChat: agency sees AGENCY chats only, team sees everything", () => {
    expect(visibleInChat(staff)).toEqual({ chat: { access: "AGENCY" } });
    expect(visibleInChat(admin)).toEqual({});
    expect(visibleInChat(member)).toEqual({});
  });
  it("liveTeamWork: TEAM actions already live for an agency (and any unknown viewer), null for the team", () => {
    const now = new Date("2026-12-18T09:00:00Z");
    for (const me of [agency, staff, unknown]) expect(liveTeamWork(me, now)).toEqual({ access: "TEAM", kind: "ACTION", wentLiveAt: { lte: now } });
    for (const me of [admin, manager, member]) expect(liveTeamWork(me, now)).toBeNull();
  });
  it("runSees: AGENCY run sees AGENCY only, TEAM run sees all", () => {
    expect(runSees("AGENCY")).toEqual({ access: "AGENCY" });
    expect(runSees("TEAM")).toEqual({});
  });
  it("canWriteInChat", () => {
    expect(canWriteInChat(agency, "AGENCY")).toBe(true);
    expect(canWriteInChat(agency, "TEAM")).toBe(false);
    expect(canWriteInChat(admin, "AGENCY")).toBe(true);
    expect(canWriteInChat(admin, "TEAM")).toBe(true);
    expect(canWriteInChat(manager, "AGENCY")).toBe(true);
    expect(canWriteInChat(manager, "TEAM")).toBe(true);
    expect(canWriteInChat(member, "AGENCY")).toBe(false);
    expect(canWriteInChat(member, "TEAM")).toBe(true);
  });
  it("an agency user never writes in a TEAM chat, even if canWrite is somehow wrong", () => {
    expect(canWriteInChat({ ...agency, canWrite: true }, "TEAM")).toBe(false);
  });
  it("fails closed on an unknown viewer kind", () => {
    expect(accessFor(unknown)).toBe("AGENCY");
    expect(visibleWork(unknown)).toEqual({ access: "AGENCY" });
    expect(visibleInChat(unknown)).toEqual({ chat: { access: "AGENCY" } });
    expect(canWriteInChat(unknown, "TEAM")).toBe(false);
  });
});

describe("requireTeamChatWrite", () => {
  const auth = portalAuth as jest.Mock;
  it("refuses when not signed in", async () => {
    auth.mockResolvedValue(null);
    expect(await requireTeamChatWrite()).toEqual({ ok: false, error: "Please sign in again." });
  });
  it("lets a MEMBER through (caller checks canWriteInChat)", async () => {
    auth.mockResolvedValue(member);
    expect(await requireTeamChatWrite()).toEqual({ ok: true, me: member });
  });
  it("lets an agency user through too", async () => {
    auth.mockResolvedValue(agency);
    expect(await requireTeamChatWrite()).toEqual({ ok: true, me: agency });
  });
});
