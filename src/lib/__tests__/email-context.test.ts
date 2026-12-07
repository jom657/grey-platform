/**
 * @jest-environment node
 */
// Task E1: mail to a platform user picks its context from the user, not the address.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    agency: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        ({ agency_magnet: { brandName: "Magnet House", logoUrl: null }, E2_agency_bravo: { brandName: "Bravo Digital", logoUrl: "https://cdn.bravo.test/l.png" } })[where.id] ?? null,
      ),
    },
  },
}));

import prisma from "@/lib/prisma";
import { digestGroupsForUser, emailContextForUser, queueAgencyWhere, taskAgencyWhere } from "@/lib/email-context";

const find = prisma.user.findUnique as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("team roles and agency staff get team email", async () => {
  for (const role of ["ADMIN", "MANAGER", "MEMBER", "AGENCY"]) {
    find.mockResolvedValueOnce({ role, clientOf: [] });
    expect(await emailContextForUser("u1", "E1_project_b")).toBe("team");
  }
});

it("a CLIENT user: the project the mail is about", async () => {
  find.mockResolvedValue({ role: "CLIENT", clientOf: [{ id: "E1_project_magnet" }] });
  expect(await emailContextForUser("c1", "E1_project_b")).toEqual({ projectId: "E1_project_b" });
});

it("a CLIENT user with no project named: its first portal project", async () => {
  find.mockResolvedValue({ role: "CLIENT", clientOf: [{ id: "E1_project_magnet" }] });
  expect(await emailContextForUser("c1")).toEqual({ projectId: "E1_project_magnet" });
});

it("a CLIENT user with no project at all: an empty context, which sendEmail refuses", async () => {
  find.mockResolvedValue({ role: "CLIENT", clientOf: [] });
  expect(await emailContextForUser("c1")).toEqual({});
});

// Task E2: a CLIENT user's digest is split per agency, never mixed.
describe("digestGroupsForUser", () => {
  it("agency staff (role AGENCY) get no digest at all", async () => {
    find.mockResolvedValue({ role: "AGENCY", clientOf: [] });
    expect(await digestGroupsForUser("agency_staff")).toEqual([]);
  });

  it("team: one team digest", async () => {
    find.mockResolvedValue({ role: "MEMBER", clientOf: [] });
    expect(await digestGroupsForUser("u1")).toEqual([{ agencyId: null, context: "team", brand: null, includeUnscoped: true }]);
  });

  it("a CLIENT on projects of two agencies: one digest per agency, each in its own name, stable order", async () => {
    // clientOf comes oldest first: Magnet's project is the oldest.
    find.mockResolvedValue({
      role: "CLIENT",
      clientOf: [{ agencyId: "agency_magnet" }, { agencyId: "E2_agency_bravo" }, { agencyId: "agency_magnet" }],
    });
    expect(await digestGroupsForUser("c1")).toEqual([
      {
        agencyId: "E2_agency_bravo",
        context: { agencyId: "E2_agency_bravo" },
        brand: { name: "Bravo Digital", logoUrl: "https://cdn.bravo.test/l.png" },
        includeUnscoped: false,
      },
      { agencyId: "agency_magnet", context: { agencyId: "agency_magnet" }, brand: { name: "Magnet House", logoUrl: null }, includeUnscoped: true },
    ]);
  });

  it("queued mail about no task and no project goes to the oldest-project agency's digest, never stranded", () => {
    expect(queueAgencyWhere("agency_magnet", true)).toEqual({
      OR: [
        { task: { project: { agencyId: "agency_magnet" } } },
        { taskId: null, project: { agencyId: "agency_magnet" } },
        { taskId: null, projectId: null },
      ],
    });
  });

  it("a CLIENT with no project gets no digest", async () => {
    find.mockResolvedValue({ role: "CLIENT", clientOf: [] });
    expect(await digestGroupsForUser("c1")).toEqual([]);
  });

  it("each digest only reads its agency's tasks and queued email", () => {
    expect(taskAgencyWhere("E2_agency_bravo")).toEqual({ project: { agencyId: "E2_agency_bravo" } });
    expect(queueAgencyWhere("E2_agency_bravo")).toEqual({
      OR: [{ task: { project: { agencyId: "E2_agency_bravo" } } }, { taskId: null, project: { agencyId: "E2_agency_bravo" } }],
    });
    expect(taskAgencyWhere(null)).toEqual({});
    expect(queueAgencyWhere(null)).toEqual({});
  });
});
