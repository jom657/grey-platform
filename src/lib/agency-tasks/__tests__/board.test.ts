import { Prisma } from "@prisma/client";

const clash = () => new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "x" });
const state = { projectCalls: 0, boardCalls: 0, boardExists: false };

const db = {
  clientAccount: { findFirst: async () => ({ id: "c", businessName: "Biz" }) },
  project: {
    findFirst: async () => (state.projectCalls > 0 ? { id: "p" } : null),
    create: async () => {
      state.projectCalls++;
      throw clash(); // X created the project first
    },
  },
  subproject: {
    findFirst: async (args: { where: { projectId?: string } }) =>
      args.where.projectId && state.boardExists ? { id: "s", projectId: "p" } : null,
  },
  $transaction: async () => {
    state.boardCalls++;
    state.boardExists = true; // X's sub-project commits meanwhile
    throw clash();
  },
};
jest.mock("@/lib/tenant/db", () => ({ tenantDb: () => db }));

import { ensureClientProject } from "../project";

it("returns the existing ids when the project and then the first sub-project create both clash", async () => {
  // First pass: project create clashes, sub-project not visible yet. Second pass: no sub-project, its create clashes, now visible.
  const origFind = db.subproject.findFirst;
  let reads = 0;
  db.subproject.findFirst = async (args) => {
    reads++;
    return reads >= 3 ? { id: "s", projectId: "p" } : origFind(args);
  };
  state.boardExists = false;
  await expect(ensureClientProject("a", "c", "u")).resolves.toEqual({ projectId: "p", firstSubprojectId: "s" });
  expect(state.projectCalls).toBe(1);
  expect(state.boardCalls).toBe(1);
});
