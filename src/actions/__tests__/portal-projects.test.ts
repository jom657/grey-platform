import fs from "fs";
import path from "path";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

class AgencyTaskNotFound extends Error {}
jest.mock("@/lib/agency-tasks/board", () => ({ AgencyTaskNotFound }));
const pr = {
  loadClientProject: jest.fn(),
  loadSubprojectBoard: jest.fn(),
  loadSubprojectSummaries: jest.fn(),
  ensureClientProject: jest.fn(),
  assertProjectSubproject: jest.fn(),
  assertProjectColumn: jest.fn(),
};
jest.mock("@/lib/agency-tasks/project", () => ({ ...pr, FIRST_SUBPROJECT_NAME: "Agency tasks" }));
class StructureError extends Error {}
const st = {
  createSubprojectWithColumns: jest.fn(),
  renameSubproject: jest.fn(),
  deleteSubprojectChecked: jest.fn(),
  reorderSubprojectsIn: jest.fn(),
  setShowOnReport: jest.fn(),
  createColumnIn: jest.fn(),
  updateColumnIn: jest.fn(),
  deleteColumnChecked: jest.fn(),
  setColumnDoneIn: jest.fn(),
  reorderColumnsIn: jest.fn(),
};
jest.mock("@/lib/projects/structure", () => ({
  StructureError,
  cleanSubprojectName: (n: string) => {
    const c = (n ?? "").trim();
    if (!c) throw new StructureError("Give the sub-project a name");
    return c;
  },
  ...st,
}));
const agencyHasTasks = jest.fn();
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks }));
const people = { listAssignableStaff: jest.fn(), peopleForTasks: jest.fn() };
jest.mock("@/lib/agency-tasks/people", () => people);
const getAgencyBrand = jest.fn();
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand }));
const sendEmail = jest.fn();
jest.mock("@/lib/email", () => ({ sendEmail }));
const db = {
  tag: "tenant-db",
  clientAccount: { findMany: jest.fn(), findFirst: jest.fn() },
  project: { findMany: jest.fn() },
  subproject: { groupBy: jest.fn() },
  notification: { create: jest.fn(), createMany: jest.fn() },
  reminder: { create: jest.fn(), createMany: jest.fn() },
};
const tenantDb = jest.fn((agencyId: string) => (agencyId ? db : db));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (a: string) => tenantDb(a) }));

import * as actions from "../portal-projects";
import { revalidatePath } from "next/cache";

const owner = { userId: "u1", agencyId: "agA", agencyRole: "OWNER", viewer: "agency", canWrite: true };
const member = { agencyId: "agA", viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false };

const writes: [string, () => Promise<unknown>][] = [
  ["createPortalSubproject", () => actions.createPortalSubproject("c1", "SEO")],
  ["renamePortalSubproject", () => actions.renamePortalSubproject("s1", "SEO")],
  ["deletePortalSubproject", () => actions.deletePortalSubproject("s1")],
  ["reorderPortalSubprojects", () => actions.reorderPortalSubprojects("c1", ["s1"])],
  ["setPortalSubprojectOnReport", () => actions.setPortalSubprojectOnReport("s1", false)],
  ["createPortalColumn", () => actions.createPortalColumn("s1", "Review")],
  ["updatePortalColumn", () => actions.updatePortalColumn("col1", { name: "Review" })],
  ["deletePortalColumn", () => actions.deletePortalColumn("col1")],
  ["setPortalColumnDone", () => actions.setPortalColumnDone("col1", true)],
  ["reorderPortalColumns", () => actions.reorderPortalColumns("s1", ["col1"])],
];
const reads: [string, () => Promise<unknown>][] = [
  ["listPortalProjects", () => actions.listPortalProjects()],
  ["getPortalProject", () => actions.getPortalProject("c1")],
  ["getPortalProjectOverview", () => actions.getPortalProjectOverview("c1")],
];
const allLib = () => [...Object.values(st), ...Object.values(pr)];

const realProject = {
  projectId: "p1",
  subprojects: [
    { id: "s1", name: "Agency tasks", position: 0, showOnReport: true, system: null },
    { id: "s2", name: "Magnet SEO", position: 1, showOnReport: false, system: null },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(owner);
  agencyHasTasks.mockResolvedValue(true);
  getAgencyBrand.mockResolvedValue({ name: "Acme", logoUrl: null });
  pr.loadClientProject.mockResolvedValue(realProject);
  pr.loadSubprojectBoard.mockResolvedValue({ projectId: "p1", subprojectId: "s1", columns: [] });
  pr.loadSubprojectSummaries.mockResolvedValue([]);
  pr.ensureClientProject.mockResolvedValue({ projectId: "p1", firstSubprojectId: "s1" });
  pr.assertProjectSubproject.mockResolvedValue({ clientAccountId: "c1", projectId: "p1", system: null });
  pr.assertProjectColumn.mockResolvedValue({ clientAccountId: "c1", projectId: "p1", subprojectId: "s1" });
  st.createSubprojectWithColumns.mockResolvedValue({ id: "s9" });
  st.createColumnIn.mockResolvedValue({ id: "col9", projectId: "p1" });
  people.listAssignableStaff.mockResolvedValue([]);
  people.peopleForTasks.mockResolvedValue({});
  db.clientAccount.findMany.mockResolvedValue([]);
  db.clientAccount.findFirst.mockResolvedValue({ id: "c1", businessName: "Bob's Plumbing" });
  db.project.findMany.mockResolvedValue([]);
  db.subproject.groupBy.mockResolvedValue([]);
});

describe("portal project actions", () => {
  it.each(writes)("every write refuses a team MEMBER: %s", async (_n, call) => {
    portalAuth.mockResolvedValue(member);
    expect(await call()).toEqual({ ok: false, error: "Only admins and managers can change this" });
    for (const fn of allLib()) expect(fn).not.toHaveBeenCalled();
  });

  it.each([...writes, ...reads])("every action refuses when tool:tasks is off: %s", async (_n, call) => {
    agencyHasTasks.mockResolvedValue(false);
    expect(await call()).toEqual({ ok: false, error: "Tasks aren't turned on for your agency." });
    for (const fn of [...allLib(), db.clientAccount.findMany, db.project.findMany]) expect(fn).not.toHaveBeenCalled();
  });

  it.each(reads)("reads work for a team MEMBER: %s", async (_n, call) => {
    portalAuth.mockResolvedValue(member);
    expect(await call()).toMatchObject({ ok: true });
  });

  it.each([...writes, ...reads])("signed-out refuses: %s", async (_n, call) => {
    portalAuth.mockResolvedValue(null);
    expect(await call()).toMatchObject({ ok: false });
  });

  it("a foreign or stale (deleted) id returns Not found and writes nothing", async () => {
    pr.loadClientProject.mockRejectedValue(new AgencyTaskNotFound());
    pr.ensureClientProject.mockRejectedValue(new AgencyTaskNotFound());
    pr.assertProjectSubproject.mockRejectedValue(new AgencyTaskNotFound());
    pr.assertProjectColumn.mockRejectedValue(new AgencyTaskNotFound());
    for (const [n, call] of [...writes, ...reads.filter(([n]) => n.startsWith("getPortalProject"))]) {
      expect([n, await call()]).toEqual([n, { ok: false, error: "Not found" }]);
    }
    for (const fn of Object.values(st)) expect(fn).not.toHaveBeenCalled();
  });

  it("structure errors show their message, anything else stays generic", async () => {
    st.deleteSubprojectChecked.mockRejectedValueOnce(new StructureError("This group is used by client requests and can't be deleted"));
    expect(await actions.deletePortalSubproject("s1")).toEqual({ ok: false, error: "This group is used by client requests and can't be deleted" });
    expect(st.deleteSubprojectChecked).toHaveBeenCalledWith(db, "s1", { allowSystem: false });
    st.deleteColumnChecked.mockRejectedValueOnce(new StructureError("Keep at least one Done column"));
    expect(await actions.deletePortalColumn("col1")).toEqual({ ok: false, error: "Keep at least one Done column" });
    expect(st.deleteColumnChecked).toHaveBeenCalledWith(db, "col1", { keepOneDone: true });
    st.renameSubproject.mockRejectedValueOnce(new Error("prisma blew up at table Subproject"));
    expect(await actions.renamePortalSubproject("s1", "x")).toEqual({ ok: false, error: "Something went wrong." });
  });

  it("writes pass tenantDb(session agency) to the helpers and revalidate the project, tasks and client pages", async () => {
    expect(await actions.renamePortalSubproject("s1", "Local SEO")).toEqual({ ok: true });
    expect(tenantDb).toHaveBeenCalledWith("agA");
    expect(pr.assertProjectSubproject).toHaveBeenCalledWith("agA", "s1");
    expect(st.renameSubproject).toHaveBeenCalledWith(db, "s1", "Local SEO");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/projects/c1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/tasks");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c1");

    await actions.setPortalSubprojectOnReport("s1", false);
    expect(st.setShowOnReport).toHaveBeenCalledWith(db, "s1", false);
    await actions.reorderPortalSubprojects("c1", ["s2", "s1"]);
    expect(pr.loadClientProject).toHaveBeenCalledWith("agA", "c1");
    expect(st.reorderSubprojectsIn).toHaveBeenCalledWith(db, "p1", ["s2", "s1"]);

    expect(await actions.createPortalColumn("s1", "Review")).toEqual({ ok: true, id: "col9" });
    expect(st.createColumnIn).toHaveBeenCalledWith(db, "s1", "Review");
    await actions.updatePortalColumn("col1", { name: "QA", color: "#22c55e" });
    expect(pr.assertProjectColumn).toHaveBeenCalledWith("agA", "col1");
    expect(st.updateColumnIn).toHaveBeenCalledWith(db, "col1", { name: "QA", color: "#22c55e" });
    await actions.setPortalColumnDone("col1", false);
    expect(st.setColumnDoneIn).toHaveBeenCalledWith(db, "col1", false, { keepOneDone: true });
    await actions.reorderPortalColumns("s1", ["col2", "col1"]);
    expect(st.reorderColumnsIn).toHaveBeenCalledWith(db, "s1", ["col2", "col1"]);
  });

  it("updatePortalColumn refuses a colour that isn't a hex colour", async () => {
    expect(await actions.updatePortalColumn("col1", { color: "red; background:url(x)" })).toMatchObject({ ok: false });
    expect(st.updateColumnIn).not.toHaveBeenCalled();
  });

  it("reordering sub-projects of a client with no project yet is Not found", async () => {
    pr.loadClientProject.mockResolvedValue({ projectId: null, subprojects: [{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }] });
    expect(await actions.reorderPortalSubprojects("c1", ["virtual"])).toEqual({ ok: false, error: "Not found" });
    expect(st.reorderSubprojectsIn).not.toHaveBeenCalled();
  });

  it("createPortalSubproject ensures the client project first, then adds the new one on the report", async () => {
    expect(await actions.createPortalSubproject("c1", " SEO ")).toEqual({ ok: true, id: "s9" });
    expect(pr.ensureClientProject).toHaveBeenCalledWith("agA", "c1", "u1");
    expect(st.createSubprojectWithColumns).toHaveBeenCalledWith(db, { projectId: "p1", name: "SEO", showOnReport: true });
    expect(revalidatePath).toHaveBeenCalledWith("/portal/projects/c1");
  });

  it("createPortalSubproject named Agency tasks on a client with no project returns the auto-created one", async () => {
    pr.loadClientProject.mockResolvedValue({ projectId: null, subprojects: [{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }] });
    expect(await actions.createPortalSubproject("c1", "agency Tasks")).toEqual({ ok: true, id: "s1" });
    expect(st.createSubprojectWithColumns).not.toHaveBeenCalled();
  });

  it("createPortalSubproject with a blank name makes no project", async () => {
    expect(await actions.createPortalSubproject("c1", "  ")).toEqual({ ok: false, error: "Give the sub-project a name" });
    expect(pr.ensureClientProject).not.toHaveBeenCalled();
  });

  it("getPortalProject with a foreign sub-project id falls back to the first", async () => {
    const r = await actions.getPortalProject("c1", "someone-elses");
    expect(r).toMatchObject({ ok: true, selected: "s1", client: { id: "c1", name: "Bob's Plumbing" } });
    expect(pr.loadSubprojectBoard).toHaveBeenCalledWith("agA", "s1", "c1");
    await actions.getPortalProject("c1", "s2");
    expect(pr.loadSubprojectBoard).toHaveBeenLastCalledWith("agA", "s2", "c1");
  });

  it("getPortalProject shows Magnet in names with the agency's brand", async () => {
    pr.loadSubprojectBoard.mockResolvedValue({
      projectId: "p1",
      subprojectId: "s2",
      columns: [{ id: "col1", name: "Magnet review", position: 0, isDone: false, color: "#6366f1", tasks: [{ id: "t1", title: "Call Magnet Marketing", columnId: "col1" }] }],
    });
    const r = await actions.getPortalProject("c1", "s2");
    expect(getAgencyBrand).toHaveBeenCalledWith("agA");
    if (!r.ok) throw new Error(r.error);
    expect(r.project.subprojects.map((s) => s.name)).toEqual(["Agency tasks", "Acme SEO"]);
    expect(r.board.columns[0].name).toBe("Acme review");
    expect(r.board.columns[0].tasks[0].title).toBe("Call Acme");
  });

  it("getPortalProjectOverview loads every sub-project's figures and no board, with the agency's brand", async () => {
    pr.loadSubprojectSummaries.mockResolvedValue([
      { id: "s1", name: "Agency tasks", overdue: 0, columns: [] },
      { id: "s2", name: "Magnet SEO", overdue: 1, columns: [{ id: "col1", name: "Magnet review", color: "#6366f1", isDone: false, count: 2 }] },
    ]);
    const r = await actions.getPortalProjectOverview("c1");
    if (!r.ok) throw new Error(r.error);
    expect(pr.loadSubprojectSummaries).toHaveBeenCalledWith("agA", realProject);
    expect(pr.loadSubprojectBoard).not.toHaveBeenCalled();
    expect(r.client).toEqual({ id: "c1", name: "Bob's Plumbing" });
    expect(r.project.subprojects.map((s) => s.name)).toEqual(["Agency tasks", "Acme SEO"]);
    expect(r.summaries[1]).toMatchObject({ name: "Acme SEO", overdue: 1, columns: [{ name: "Acme review", count: 2 }] });
  });

  it("listPortalProjects lists active clients, those with a project first, then by name", async () => {
    db.clientAccount.findMany.mockResolvedValue([
      { id: "c1", businessName: "Alpha" },
      { id: "c2", businessName: "Beta" },
      { id: "c3", businessName: "Charlie" },
    ]);
    db.project.findMany.mockResolvedValue([{ id: "p3", clientAccountId: "c3" }, { id: "p2", clientAccountId: "c2" }]);
    db.subproject.groupBy.mockResolvedValue([{ projectId: "p3", _count: { _all: 2 } }]);
    const r = await actions.listPortalProjects();
    expect(r).toEqual({
      ok: true,
      clients: [
        { id: "c2", name: "Beta", hasProject: true, subprojectCount: 0 },
        { id: "c3", name: "Charlie", hasProject: true, subprojectCount: 2 },
        { id: "c1", name: "Alpha", hasProject: false, subprojectCount: 0 },
      ],
    });
    expect(db.clientAccount.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "ACTIVE" } }));
  });

  it("never sends email or makes Notification or Reminder rows", async () => {
    for (const [, call] of [...writes, ...reads]) await call();
    expect(sendEmail).not.toHaveBeenCalled();
    for (const fn of [db.notification.create, db.notification.createMany, db.reminder.create, db.reminder.createMany]) expect(fn).not.toHaveBeenCalled();
    const src = fs.readFileSync(path.resolve(__dirname, "../portal-projects.ts"), "utf8");
    expect(/queueEmail|createNotification|createReminder|sendEmail|whatsapp|notification|reminder/i.test(src)).toBe(false);
  });
});
