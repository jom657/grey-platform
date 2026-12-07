/**
 * @jest-environment node
 */
// The team's column and sub-project actions run their writes through src/lib/projects/structure.ts
// with the team's rules (allowSystem, keepOneDone false), keep their own messages, and the new
// report switch has updateSubproject's access.
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/activity", () => ({ logActivity: jest.fn(), ActivityTypes: {} }));
jest.mock("@/lib/prisma", () => {
  const db = {
    user: { findUnique: jest.fn() },
    project: { findUnique: jest.fn(), findFirst: jest.fn() },
    subproject: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), delete: jest.fn() },
    column: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), count: jest.fn() },
    task: { count: jest.fn() },
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  return { __esModule: true, default: db };
});

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { createColumn, deleteColumn, reorderColumns, setColumnDone } from "../columns";
import { deleteSubproject, setSubprojectShowOnReport } from "../subprojects";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const mockAuth = auth as unknown as jest.Mock;

const SYSTEM_SUB = { id: "s1", projectId: "p1", isClientRequests: true, isEmailTasks: false, isMeetingNotes: false };

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  db.subproject.findUnique.mockResolvedValue({ projectId: "p1" });
  db.subproject.findFirst.mockResolvedValue(SYSTEM_SUB);
  db.project.findUnique.mockResolvedValue({ ownerId: "someone-else" });
});

describe("setSubprojectShowOnReport", () => {
  it("lets a manager turn the switch on", async () => {
    db.user.findUnique.mockResolvedValue({ role: "MANAGER" });
    await expect(setSubprojectShowOnReport("s1", true)).resolves.toEqual({ success: true });
    expect(db.subproject.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { showOnReport: true } });
    expect(revalidatePath).toHaveBeenCalledWith("/projects/p1");
    expect(revalidatePath).toHaveBeenCalledWith("/projects/p1/s1");
  });

  it("refuses a member who doesn't own the project, as updateSubproject does", async () => {
    db.user.findUnique.mockResolvedValue({ role: "MEMBER" });
    await expect(setSubprojectShowOnReport("s1", true)).resolves.toEqual({ error: "Only managers and admins can update subprojects" });
    expect(db.subproject.update).not.toHaveBeenCalled();
  });

  it("refuses without a session", async () => {
    mockAuth.mockResolvedValue(null);
    await expect(setSubprojectShowOnReport("s1", true)).resolves.toEqual({ error: "Unauthorized" });
  });
});

describe("team rules through the shared helpers", () => {
  it("still lets a manager delete a system sub-project", async () => {
    db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
    await expect(deleteSubproject("s1")).resolves.toEqual({ success: true });
    expect(db.subproject.delete).toHaveBeenCalledWith({ where: { id: "s1" } });
  });

  it("deletes the last Done column and keeps its own message for a column with tasks", async () => {
    const project = { id: "p1", ownerId: "u1", members: [] };
    db.column.findUnique.mockResolvedValue({ id: "c1", subprojectId: "s1", project, _count: { tasks: 0 } });
    db.column.findFirst.mockResolvedValue({ id: "c1", projectId: "p1", subprojectId: "s1", isDone: true, color: "#000" });
    db.task.count.mockResolvedValue(0);
    db.column.count.mockResolvedValue(1);
    await expect(deleteColumn("c1")).resolves.toEqual({ success: true });
    expect(db.column.delete).toHaveBeenCalledWith({ where: { id: "c1" } });

    db.column.findUnique.mockResolvedValue({ id: "c1", subprojectId: "s1", project, _count: { tasks: 2 } });
    await expect(deleteColumn("c1")).resolves.toEqual({ error: "Cannot delete column with tasks. Move tasks first." });
  });

  it("unmarks the last Done column", async () => {
    db.column.findUnique.mockResolvedValue({ subprojectId: "s1", project: { id: "p1", ownerId: "u1", members: [] } });
    db.column.findFirst.mockResolvedValue({ id: "c1", projectId: "p1", subprojectId: "s1", isDone: true, color: "#000" });
    db.column.count.mockResolvedValue(1);
    await expect(setColumnDone("c1", false)).resolves.toEqual({ success: true });
    expect(db.column.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { isDone: false } });
  });
});

describe("the sub-project must belong to the authorised project", () => {
  function form(fields: Record<string, string>) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  }

  beforeEach(() => {
    // The user can reach project A.
    db.project.findFirst.mockResolvedValue({ id: "pA" });
  });

  it("createColumn refuses project B's sub-project and writes nothing", async () => {
    // Sub-project sB belongs to pB: the (id, projectId=pA) lookup finds nothing.
    db.subproject.findFirst.mockImplementation(async (a: { where: { id: string; projectId?: string } }) =>
      a.where.projectId === "pA" ? null : { ...SYSTEM_SUB, id: "sB", projectId: "pB" });
    const result = await createColumn({}, form({ projectId: "pA", subprojectId: "sB", name: "Sneaky" }));
    expect(result).toEqual({ error: "Project not found or access denied" });
    expect(db.subproject.findFirst).toHaveBeenCalledWith({ where: { id: "sB", projectId: "pA" }, select: { id: true } });
    expect(db.column.create).not.toHaveBeenCalled();
    expect(db.column.update).not.toHaveBeenCalled();
  });

  it("createColumn still adds to the project's own sub-project", async () => {
    db.subproject.findFirst.mockResolvedValue({ id: "sA", projectId: "pA", isClientRequests: false, isEmailTasks: false, isMeetingNotes: false });
    db.column.findMany.mockResolvedValue([{ id: "c1", position: 0, isDone: false }]);
    db.column.create.mockResolvedValue({ id: "new" });
    await expect(createColumn({}, form({ projectId: "pA", subprojectId: "sA", name: "Review" }))).resolves.toEqual({ success: true });
    expect(db.column.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ name: "Review", position: 1, projectId: "pA", subprojectId: "sA" }),
    }));
  });

  it("reorderColumns refuses project B's sub-project and writes nothing", async () => {
    db.subproject.findFirst.mockResolvedValue(null);
    db.column.findMany.mockResolvedValue([{ id: "c1", position: 0, isDone: false }, { id: "c2", position: 1, isDone: false }]);
    await expect(reorderColumns("pA", "sB", "c2", 0)).resolves.toEqual({ error: "Project not found or access denied" });
    expect(db.subproject.findFirst).toHaveBeenCalledWith({ where: { id: "sB", projectId: "pA" }, select: { id: true } });
    expect(db.column.update).not.toHaveBeenCalled();
  });

  it("reorderColumns still reorders the project's own sub-project", async () => {
    db.subproject.findFirst.mockResolvedValue({ id: "sA" });
    db.column.findMany.mockResolvedValue([{ id: "c1", position: 0, isDone: false }, { id: "c2", position: 1, isDone: false }]);
    await expect(reorderColumns("pA", "sA", "c2", 0)).resolves.toEqual({ success: true });
    expect(db.column.update).toHaveBeenCalledWith({ where: { id: "c2" }, data: { position: 0 } });
    expect(db.column.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { position: 1 } });
  });
});
