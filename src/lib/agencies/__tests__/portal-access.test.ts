/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    project: { findMany: jest.fn(), update: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { dropPortalAccessIfWhiteLabel } from "@/lib/agencies/portal-access";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => {
  jest.clearAllMocks();
  db.project.findMany.mockResolvedValue([
    { id: "p1", clientUsers: [{ id: "cu1" }, { id: "cu2" }] },
  ]);
});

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

it("leaves Magnet's clients alone", async () => {
  db.agency.findUnique.mockResolvedValue({ kind: "HOUSE" });
  expect(await dropPortalAccessIfWhiteLabel("c1", "agency_magnet")).toBe(0);
  expect(db.project.update).not.toHaveBeenCalled();
});

it("does nothing when the project has no portal users", async () => {
  db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL" });
  db.project.findMany.mockResolvedValue([{ id: "p1", clientUsers: [] }]);
  expect(await dropPortalAccessIfWhiteLabel("c1", "kogan")).toBe(0);
  expect(db.project.update).not.toHaveBeenCalled();
});
