// portalAuth(): the one context every portal entry point uses. A real AGENCY
// user gets their own agency (unchanged, never the switcher's cookie). An
// active team user (ADMIN / MANAGER / MEMBER) gets the agency picked in the
// sidebar switcher, writing only if they may (active ADMIN or MANAGER).
// Anything else is null.
const mockBaseAuth = jest.fn();
jest.mock("next-auth", () => ({
  __esModule: true,
  default: jest.fn(() => ({ handlers: {}, auth: mockBaseAuth, signIn: jest.fn(), signOut: jest.fn() })),
}));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

const userFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
jest.mock("@/actions/client-auth", () => ({ verifyClientCode: jest.fn() }));

const getAgencyScope = jest.fn();
jest.mock("@/lib/agencies/scope", () => ({ getAgencyScope: () => getAgencyScope() }));
const teamMayConnectReportingLogin = jest.fn();
jest.mock("@/lib/agency-workspace/team-access", () => ({
  teamMayConnectReportingLogin: (id: string) => teamMayConnectReportingLogin(id),
}));

import { agencyAuth, portalAuth, portalViewerActive, type PortalContext } from "@/lib/auth";

const session = (id: string, role: string) => ({ user: { id, email: `${id}@b.test`, role }, expires: "2099-01-01" });

beforeEach(() => {
  jest.clearAllMocks();
  getAgencyScope.mockResolvedValue("agB");
  teamMayConnectReportingLogin.mockImplementation(async (id: string) => id !== "member1");
});

describe("real AGENCY users are unchanged", () => {
  it("get their own agency and role, never the switcher's agency", async () => {
    mockBaseAuth.mockResolvedValue(session("staff1", "AGENCY"));
    userFindUnique.mockResolvedValue({ id: "staff1", role: "AGENCY", isActive: true, agencyId: "agA", agencyRole: "STAFF" });
    await expect(portalAuth()).resolves.toEqual({
      viewer: "agency",
      userId: "staff1",
      agencyId: "agA",
      agencyRole: "STAFF",
      canWrite: true,
    });
    expect(getAgencyScope).not.toHaveBeenCalled();
    await expect(agencyAuth()).resolves.toEqual({ userId: "staff1", agencyId: "agA", agencyRole: "STAFF" });
  });

  it("a deactivated agency user gets nothing, even with a scope cookie", async () => {
    mockBaseAuth.mockResolvedValue(session("staff1", "AGENCY"));
    userFindUnique.mockResolvedValue({ id: "staff1", role: "AGENCY", isActive: false, agencyId: "agA", agencyRole: "STAFF" });
    await expect(portalAuth()).resolves.toBeNull();
    expect(getAgencyScope).not.toHaveBeenCalled();
  });
});

describe("team viewer", () => {
  it.each(["ADMIN", "MANAGER"])("an active %s with an agency picked works in that agency's portal", async (role) => {
    mockBaseAuth.mockResolvedValue(session("mgr1", role));
    userFindUnique.mockResolvedValue({ id: "mgr1", role, isActive: true });
    await expect(portalAuth()).resolves.toEqual({
      viewer: "team",
      userId: "mgr1",
      agencyId: "agB",
      teamRole: role,
      canWrite: true,
    });
    expect(teamMayConnectReportingLogin).toHaveBeenCalledWith("mgr1");
  });

  it("an active MEMBER sees the picked agency read-only", async () => {
    mockBaseAuth.mockResolvedValue(session("member1", "MEMBER"));
    userFindUnique.mockResolvedValue({ id: "member1", role: "MEMBER", isActive: true });
    await expect(portalAuth()).resolves.toEqual({
      viewer: "team",
      userId: "member1",
      agencyId: "agB",
      teamRole: "MEMBER",
      canWrite: false,
    });
  });

  it("no agency picked (scope null) gives null", async () => {
    mockBaseAuth.mockResolvedValue(session("mgr1", "MANAGER"));
    userFindUnique.mockResolvedValue({ id: "mgr1", role: "MANAGER", isActive: true });
    getAgencyScope.mockResolvedValue(null);
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a deactivated team user gets null", async () => {
    mockBaseAuth.mockResolvedValue(session("mgr1", "MANAGER"));
    userFindUnique.mockResolvedValue({ id: "mgr1", role: "MANAGER", isActive: false });
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a session whose database role changed (e.g. to CLIENT) gets null", async () => {
    mockBaseAuth.mockResolvedValue(session("mgr1", "MANAGER"));
    userFindUnique.mockResolvedValue({ id: "mgr1", role: "CLIENT", isActive: true });
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a changed team role counts at once, without signing in again", async () => {
    mockBaseAuth.mockResolvedValue(session("mgr1", "MEMBER"));
    userFindUnique.mockResolvedValue({ id: "mgr1", role: "ADMIN", isActive: true });
    await expect(portalAuth()).resolves.toMatchObject({ viewer: "team", teamRole: "ADMIN" });
  });

  it("a missing user gets null", async () => {
    mockBaseAuth.mockResolvedValue(session("mgr1", "MANAGER"));
    userFindUnique.mockResolvedValue(null);
    await expect(portalAuth()).resolves.toBeNull();
  });
});

describe("everyone else", () => {
  it("a CLIENT gets null", async () => {
    mockBaseAuth.mockResolvedValue(session("c1", "CLIENT"));
    userFindUnique.mockResolvedValue({ id: "c1", role: "CLIENT", isActive: true });
    await expect(portalAuth()).resolves.toBeNull();
    expect(getAgencyScope).not.toHaveBeenCalled();
  });

  it("no session gets null", async () => {
    mockBaseAuth.mockResolvedValue(null);
    await expect(portalAuth()).resolves.toBeNull();
  });
});

describe("portalViewerActive(), asked while a live stream is open", () => {
  const staff: PortalContext = { viewer: "agency", userId: "staff1", agencyId: "agA", agencyRole: "STAFF", canWrite: true };
  const team: PortalContext = { viewer: "team", userId: "mgr1", agencyId: "agB", teamRole: "MANAGER", canWrite: true };
  const agencyRow = { id: "staff1", role: "AGENCY", isActive: true, agencyId: "agA", agencyRole: "STAFF" };

  it.each([
    ["an active agency user", staff, agencyRow, true],
    ["a switched-off agency user", staff, { ...agencyRow, isActive: false }, false],
    ["an agency user moved to another agency", staff, { ...agencyRow, agencyId: "agB" }, false],
    ["a deleted agency user", staff, null, false],
    ["an active team member", team, { role: "MEMBER", isActive: true }, true],
    ["a switched-off team member", team, { role: "MANAGER", isActive: false }, false],
    ["a team member turned into an agency user", team, { ...agencyRow, agencyId: "agB" }, false],
    ["a deleted team member", team, null, false],
  ])("%s", async (_who, me, row, allowed) => {
    userFindUnique.mockResolvedValue(row);
    await expect(portalViewerActive(me)).resolves.toBe(allowed);
    expect(mockBaseAuth).not.toHaveBeenCalled(); // there is no request to read a cookie from
  });
});
