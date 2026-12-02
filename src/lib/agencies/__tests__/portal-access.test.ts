/**
 * @jest-environment node
 *
 * E2 review ruling: when a project's client changes, the previous client's
 * portal users lose that project (no carry-over, across agencies or not).
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findMany: jest.fn(), update: jest.fn() },
    emailQueue: { updateMany: jest.fn() },
    user: { updateMany: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { releasePortalUsersOnClientChange, snapshotProjectClients } from "../portal-access";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("snapshots each project's current client", async () => {
  db.project.findMany.mockResolvedValue([{ id: "E2_p1", clientAccountId: "E2_c1" }]);
  expect(await snapshotProjectClients(["E2_p1", "E2_p1"])).toEqual(new Map([["E2_p1", "E2_c1"]]));
});

it("a changed client drops the previous portal users, skips their queued mail and switches off orphans", async () => {
  db.project.findMany.mockResolvedValue([
    { id: "E2_p1", clientAccountId: "E2_c2", clientUsers: [{ id: "E2_u1" }] },
    { id: "E2_p2", clientAccountId: "E2_c3", clientUsers: [{ id: "E2_u2" }] },
  ]);
  const before = new Map([
    ["E2_p1", "E2_c1"], // moved to another client
    ["E2_p2", "E2_c3"], // unchanged
  ]);
  expect(await releasePortalUsersOnClientChange(before)).toBe(1);
  expect(db.project.update).toHaveBeenCalledTimes(1);
  expect(db.project.update).toHaveBeenCalledWith({ where: { id: "E2_p1" }, data: { clientUsers: { disconnect: [{ id: "E2_u1" }] } } });
  expect(db.emailQueue.updateMany.mock.calls[0][0].where).toMatchObject({ userId: { in: ["E2_u1"] }, projectId: { in: ["E2_p1"] } });
  expect(db.user.updateMany.mock.calls[0][0].where).toMatchObject({ id: { in: ["E2_u1"] }, role: "CLIENT", clientOf: { none: {} } });
});

it("unlinking (client → none) counts as a change too", async () => {
  db.project.findMany.mockResolvedValue([{ id: "E2_p1", clientAccountId: null, clientUsers: [{ id: "E2_u1" }] }]);
  expect(await releasePortalUsersOnClientChange(new Map([["E2_p1", "E2_c1"]]))).toBe(1);
});
