/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    project: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    emailQueue: { updateMany: jest.fn() },
    user: { updateMany: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { dropPortalAccessForProject, dropPortalAccessIfWhiteLabel } from "@/lib/agencies/portal-access";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => {
  jest.clearAllMocks();
  db.project.findMany.mockResolvedValue([
    { id: "p1", clientUsers: [{ id: "cu1" }, { id: "cu2" }] },
  ]);
});

describe("dropPortalAccessIfWhiteLabel", () => {
  it("unlinks the client's portal users when it moves to a white-label agency", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL" });
    const removed = await dropPortalAccessIfWhiteLabel("c1", "kogan");
    expect(db.project.findMany.mock.calls[0][0].where).toEqual({ clientAccountId: "c1" });
    expect(db.project.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: { clientUsers: { disconnect: [{ id: "cu1" }, { id: "cu2" }] } },
    });
    expect(removed).toBe(2);
  });

  it("cancels their queued email about the project", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL" });
    await dropPortalAccessIfWhiteLabel("c1", "kogan");
    expect(db.emailQueue.updateMany).toHaveBeenCalledWith({
      where: { status: "PENDING", userId: { in: ["cu1", "cu2"] }, projectId: { in: ["p1"] } },
      data: { status: "SKIPPED", error: "White label client" },
    });
  });

  it("switches off portal users left with no project, so they can't get a login code", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL" });
    await dropPortalAccessIfWhiteLabel("c1", "kogan");
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["cu1", "cu2"] }, role: "CLIENT", clientOf: { none: {} } },
      data: { isActive: false },
    });
  });

  it("leaves Magnet's clients alone", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE" });
    expect(await dropPortalAccessIfWhiteLabel("c1", "agency_magnet")).toBe(0);
    expect(db.project.update).not.toHaveBeenCalled();
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it("does nothing when the project has no portal users", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL" });
    db.project.findMany.mockResolvedValue([{ id: "p1", clientUsers: [] }]);
    expect(await dropPortalAccessIfWhiteLabel("c1", "kogan")).toBe(0);
    expect(db.project.update).not.toHaveBeenCalled();
    expect(db.emailQueue.updateMany).not.toHaveBeenCalled();
  });
});

describe("dropPortalAccessForProject", () => {
  it("drops portal users from a project just linked to a white-label client", async () => {
    db.project.findUnique.mockResolvedValue({
      id: "p9",
      clientUsers: [{ id: "cu9" }],
      clientAccount: { agency: { kind: "WHITE_LABEL" } },
    });
    expect(await dropPortalAccessForProject("p9")).toBe(1);
    expect(db.project.update).toHaveBeenCalledWith({
      where: { id: "p9" },
      data: { clientUsers: { disconnect: [{ id: "cu9" }] } },
    });
  });

  it("leaves house and unlinked projects alone", async () => {
    db.project.findUnique.mockResolvedValue({ id: "p9", clientUsers: [{ id: "cu9" }], clientAccount: { agency: { kind: "HOUSE" } } });
    expect(await dropPortalAccessForProject("p9")).toBe(0);
    db.project.findUnique.mockResolvedValue({ id: "p9", clientUsers: [{ id: "cu9" }], clientAccount: null });
    expect(await dropPortalAccessForProject("p9")).toBe(0);
    expect(db.project.update).not.toHaveBeenCalled();
  });
});
