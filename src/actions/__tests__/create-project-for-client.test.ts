/**
 * @jest-environment node
 */
// "Create project" on the team's Clients list: createProjectForClient goes through
// createProject (one write path) and returns the new project's id.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
    project: { findFirst: jest.fn(), create: jest.fn(), findUnique: jest.fn(), count: jest.fn(), update: jest.fn() },
    subproject: { create: jest.fn() },
    column: { create: jest.fn() },
    agency: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/notifications/email-queue", () => ({ queueEmail: jest.fn(), queueEmailWithRoleCheck: jest.fn() }));
jest.mock("@/lib/activity", () => ({ logActivity: jest.fn(), ActivityTypes: {} }));
jest.mock("@/lib/onboarding/services", () => ({
  ClientAgencyConflictError: class extends Error {},
  ensureClientAccount: jest.fn(),
  addClientServices: jest.fn(),
  parseServiceSelections: jest.fn(() => []),
}));
jest.mock("@/lib/onboarding/load-catalog", () => ({ loadCatalog: jest.fn(async () => []) }));
const assignClientToProject = jest.fn();
jest.mock("@/lib/onboarding/assign-client", () => ({ assignClientToProject }));
const sendClientWelcomeEmail = jest.fn();
jest.mock("@/lib/onboarding/client-invite-email", () => ({ sendClientWelcomeEmail }));
jest.mock("@/lib/clients/sync-magnet", () => ({ syncClientAccountToMagnet: jest.fn(async () => {}) }));
jest.mock("@/lib/projects/status", () => ({ isProjectStatus: jest.fn(), setProjectStatus: jest.fn() }));

import prisma from "@/lib/prisma";
import { createProjectForClient } from "../projects";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

// One client of agency B, no project yet, no email (like the imported clients).
const clientRow = {
  id: "cB",
  businessName: "5 Stars Roofing",
  agencyId: "agB",
  contactEmail: null,
  contactName: null,
  project: null,
  agency: { kind: "WHITE_LABEL" },
};

beforeEach(() => {
  jest.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "t1" } });
  db.user.findUnique.mockResolvedValue({ role: "MANAGER", name: "Team", email: "t@x.test" });
  db.clientAccount.findUnique.mockResolvedValue(clientRow);
  db.project.findFirst.mockResolvedValue(null);
  db.project.create.mockResolvedValue({ id: "pNew" });
  db.project.findUnique.mockResolvedValue({ id: "pNew" });
  db.subproject.create.mockResolvedValue({ id: "sp1" });
  db.column.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({ id: `col-${data.name}` }));
});

describe("createProjectForClient", () => {
  it("makes a client project named after the business, in the client's own agency, and returns its id", async () => {
    expect(await createProjectForClient("cB")).toEqual({ projectId: "pNew" });
    expect(db.project.create).toHaveBeenCalledTimes(1);
    expect(db.project.create.mock.calls[0][0].data).toMatchObject({
      name: "5 Stars Roofing",
      kind: "CLIENT",
      agencyId: "agB",
      clientAccountId: "cB",
      ownerId: "t1",
    });
  });

  it("sends nothing to a client with no email", async () => {
    await createProjectForClient("cB");
    expect(assignClientToProject).not.toHaveBeenCalled();
    expect(sendClientWelcomeEmail).not.toHaveBeenCalled();
  });

  it("a client that already has a project gets that project, nothing new is made", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ ...clientRow, project: { id: "pOld" } });
    expect(await createProjectForClient("cB")).toEqual({ projectId: "pOld" });
    expect(db.project.create).not.toHaveBeenCalled();
  });

  it.each([
    ["a MEMBER", { role: "MEMBER" }],
    ["an unknown user", null],
  ])("%s is refused before the client is read", async (_n, row) => {
    db.user.findUnique.mockResolvedValue(row);
    expect(await createProjectForClient("cB")).toEqual({ error: "Only Admins and Managers can create projects" });
    expect(db.clientAccount.findUnique).not.toHaveBeenCalled();
    expect(db.project.create).not.toHaveBeenCalled();
  });

  it("nobody signed in (or an agency user, for whom auth() is null) is refused", async () => {
    auth.mockResolvedValue(null);
    expect(await createProjectForClient("cB")).toEqual({ error: "Only Admins and Managers can create projects" });
    expect(db.project.create).not.toHaveBeenCalled();
  });

  it("an unknown client id makes nothing", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    expect(await createProjectForClient("nope")).toEqual({ error: "Client not found" });
    expect(db.project.create).not.toHaveBeenCalled();
  });

  it("a project with the same name elsewhere is named in the error and nothing is made", async () => {
    db.project.findFirst.mockResolvedValue({ id: "pOther", name: "5 Stars Roofing" });
    const r = await createProjectForClient("cB");
    expect(r).toEqual({ error: expect.stringContaining('A project called "5 Stars Roofing" already exists') });
    expect(db.project.create).not.toHaveBeenCalled();
  });
});
