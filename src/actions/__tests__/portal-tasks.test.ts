import fs from "fs";
import path from "path";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

class AgencyTaskNotFound extends Error {}
class AgencyTaskInputError extends Error {}
const assertProjectTask = jest.fn();
const loadClientProject = jest.fn();
const loadSubprojectBoard = jest.fn();
jest.mock("@/lib/agency-tasks/board", () => ({ AgencyTaskNotFound }));
jest.mock("@/lib/agency-tasks/project", () => ({ assertProjectTask, loadClientProject, loadSubprojectBoard }));
const t = {
  createAgencyTask: jest.fn(),
  updateAgencyTask: jest.fn(),
  moveAgencyTask: jest.fn(),
  moveAgencyTaskToSubproject: jest.fn(),
  deleteAgencyTask: jest.fn(),
  addAgencyTaskComment: jest.fn(),
  deleteAgencyTaskComment: jest.fn(),
  addAgencyTaskLink: jest.fn(),
  removeAgencyTaskLink: jest.fn(),
  listAgencyTasks: jest.fn(),
};
jest.mock("@/lib/agency-tasks/tasks", () => ({ AgencyTaskInputError, ...t }));
const people = {
  listAssignableStaff: jest.fn(),
  peopleForTasks: jest.fn(),
  commentAuthors: jest.fn(),
  setAgencyTaskAssignees: jest.fn(),
};
jest.mock("@/lib/agency-tasks/people", () => people);
const agencyHasTasks = jest.fn();
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks }));
const readAgencyTaskDetail = jest.fn();
jest.mock("@/lib/agency-tasks/detail", () => ({ readAgencyTaskDetail }));
const setHidden = jest.fn();
jest.mock("@/lib/reports/work-items", () => ({ setHidden }));
const getAgencyBrand = jest.fn();
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand }));
const clientFindMany = jest.fn();
jest.mock("@/lib/tenant/db", () => ({ tenantDb: () => ({ clientAccount: { findMany: clientFindMany } }) }));

import * as actions from "../portal-tasks";
import { revalidatePath } from "next/cache";

const owner = { userId: "u1", agencyId: "agA", agencyRole: "OWNER", viewer: "agency", canWrite: true };
const member = { agencyId: "agA", viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false };

const writes: [string, () => Promise<unknown>][] = [
  ["createPortalTask", () => actions.createPortalTask("c1", "virtual:0", "x")],
  ["updatePortalTask", () => actions.updatePortalTask("t1", { title: "y" })],
  ["movePortalTask", () => actions.movePortalTask("t1", "col", 0)],
  ["movePortalTaskToSubproject", () => actions.movePortalTaskToSubproject("t1", "s2")],
  ["deletePortalTask", () => actions.deletePortalTask("t1")],
  ["setPortalTaskAssignees", () => actions.setPortalTaskAssignees("t1", ["u2"])],
  ["addPortalTaskComment", () => actions.addPortalTaskComment("t1", "hi")],
  ["deletePortalTaskComment", () => actions.deletePortalTaskComment("cm1")],
  ["addPortalTaskLink", () => actions.addPortalTaskLink("t1", "https://a.com", null)],
  ["removePortalTaskLink", () => actions.removePortalTaskLink("l1")],
  ["setPortalTaskOnReport", () => actions.setPortalTaskOnReport("t1", false)],
];
const reads: [string, () => Promise<unknown>][] = [
  ["listPortalTasks", () => actions.listPortalTasks({})],
  ["getPortalTask", () => actions.getPortalTask("t1")],
];

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(owner);
  agencyHasTasks.mockResolvedValue(true);
  getAgencyBrand.mockResolvedValue({ name: "Acme", logoUrl: null });
  assertProjectTask.mockResolvedValue({ clientAccountId: "c1", projectId: "p1", subprojectId: "s1" });
  loadClientProject.mockResolvedValue({ projectId: null, subprojects: [{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }] });
  loadSubprojectBoard.mockResolvedValue({ projectId: null, subprojectId: null, columns: [] });
  people.listAssignableStaff.mockResolvedValue([]);
  people.peopleForTasks.mockResolvedValue({});
  people.commentAuthors.mockResolvedValue({});
  t.createAgencyTask.mockResolvedValue({ id: "t9" });
  t.addAgencyTaskComment.mockResolvedValue({ id: "cm9" });
  t.addAgencyTaskLink.mockResolvedValue({ id: "l9" });
  t.listAgencyTasks.mockResolvedValue([]);
  clientFindMany.mockResolvedValue([]);
  readAgencyTaskDetail.mockResolvedValue({
    task: { id: "t1", clientAccountId: "c1", title: "Fix the site" },
    comments: [
      { id: "cm1", body: "a", createdAt: new Date(), authorId: "u1" },
      { id: "cm2", body: "b", createdAt: new Date(), authorId: "u2" },
    ],
    links: [],
    subproject: { id: "s1", name: "Magnet SEO" },
    siblings: [
      { id: "s0", name: "Agency tasks" },
      { id: "s1", name: "Magnet SEO" },
    ],
    extras: { attachments: 2, subtasks: 3 },
  });
});

describe("portal task actions", () => {
  it.each(writes)("every write refuses a team MEMBER: %s", async (_n, call) => {
    portalAuth.mockResolvedValue(member);
    expect(await call()).toEqual({ ok: false, error: "Only admins and managers can change this" });
    for (const fn of [...Object.values(t), people.setAgencyTaskAssignees, setHidden]) expect(fn).not.toHaveBeenCalled();
  });

  it.each([...writes, ...reads])("every action refuses when tool:tasks is off: %s", async (_n, call) => {
    agencyHasTasks.mockResolvedValue(false);
    expect(await call()).toEqual({ ok: false, error: "Tasks aren't turned on for your agency." });
    for (const fn of [...Object.values(t), people.setAgencyTaskAssignees, setHidden, loadClientProject, loadSubprojectBoard, readAgencyTaskDetail, clientFindMany, people.listAssignableStaff, people.peopleForTasks, people.commentAuthors]) expect(fn).not.toHaveBeenCalled();
  });

  it.each(reads)("reads work for a team MEMBER: %s", async (_n, call) => {
    portalAuth.mockResolvedValue(member);
    expect(await call()).toMatchObject({ ok: true });
  });

  it.each([...writes, ...reads])("signed-out refuses: %s", async (_n, call) => {
    portalAuth.mockResolvedValue(null);
    expect(await call()).toMatchObject({ ok: false });
  });

  it("a foreign id returns Not found", async () => {
    assertProjectTask.mockRejectedValue(new AgencyTaskNotFound());
    for (const fn of Object.values(t)) fn.mockRejectedValue(new AgencyTaskNotFound());
    readAgencyTaskDetail.mockRejectedValue(new AgencyTaskNotFound());
    for (const [, call] of [...writes, ...reads.filter(([n]) => n === "getPortalTask")]) {
      expect(await call()).toEqual({ ok: false, error: "Not found" });
    }
  });

  it("getPortalTask scrubs the title, description and link titles; comments stay as written", async () => {
    readAgencyTaskDetail.mockResolvedValueOnce({
      task: { id: "t1", clientAccountId: "c1", title: "Magnet audit", description: "Ask Magnet Marketing first" },
      comments: [{ id: "cm1", body: "Magnet said hi", createdAt: new Date(), authorId: "u1" }],
      links: [
        { id: "l1", url: "https://x.test", title: "Magnet brief" },
        { id: "l2", url: "https://y.test", title: null },
      ],
      subproject: { id: "s1", name: "SEO" },
      siblings: [{ id: "s1", name: "SEO" }],
      extras: { attachments: 0, subtasks: 0 },
    });
    const r = await actions.getPortalTask("t1");
    if (!r.ok) throw new Error("expected ok");
    expect(r.task.title).toBe("Acme audit");
    expect(r.task.description).toBe("Ask Acme first");
    expect(r.links.map((l) => l.title)).toEqual(["Acme brief", null]);
    expect(r.comments[0].body).toBe("Magnet said hi");
  });

  it("comment and link removal revalidate the real client page path", async () => {
    t.deleteAgencyTaskComment.mockResolvedValue({ clientAccountId: "c7" });
    t.removeAgencyTaskLink.mockResolvedValue({ clientAccountId: "c8" });
    await actions.deletePortalTaskComment("cm1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c7");
    await actions.removePortalTaskLink("l1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c8");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/tasks");
  });

  it("validation errors show their message, other errors stay generic", async () => {
    t.createAgencyTask.mockRejectedValueOnce(new AgencyTaskInputError("Give the task a title"));
    expect(await actions.createPortalTask("c1", "virtual:0", "")).toEqual({ ok: false, error: "Give the task a title" });
    t.createAgencyTask.mockRejectedValueOnce(new Error("prisma blew up at table Task"));
    expect(await actions.createPortalTask("c1", "virtual:0", "x")).toEqual({ ok: false, error: "Something went wrong." });
  });

  it("agencyId comes from the session, never the arguments", async () => {
    const r = await actions.createPortalTask("c1", "virtual:0", "Hello");
    expect(r).toMatchObject({ ok: true, id: "t9" });
    expect(t.createAgencyTask).toHaveBeenCalledWith("agA", "c1", "virtual:0", { title: "Hello" }, "u1");
    expect(agencyHasTasks).toHaveBeenCalledWith("agA");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/tasks");
  });

  it("task-id writes derive the client from the task for revalidation and the report toggle", async () => {
    await actions.setPortalTaskOnReport("t1", false);
    expect(setHidden).toHaveBeenCalledWith("agA", "c1", "TASK", "t1", true, "u1");
    await actions.setPortalTaskOnReport("t1", true);
    expect(setHidden).toHaveBeenLastCalledWith("agA", "c1", "TASK", "t1", false, "u1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c1");
  });

  it("update parses a due date string and rejects a bad priority", async () => {
    await actions.updatePortalTask("t1", { dueDate: "2026-12-10" });
    expect(t.updateAgencyTask).toHaveBeenCalledWith("agA", "t1", { dueDate: new Date("2026-12-10T00:00:00Z") }, "u1");
    const bad = await actions.updatePortalTask("t1", { priority: "NOPE" as never });
    expect(bad).toMatchObject({ ok: false });
  });

  it("getPortalTask marks only the session user's comments as mine (none for a team viewer)", async () => {
    const r = await actions.getPortalTask("t1");
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.comments.map((c) => c.mine)).toEqual([true, false]);
    portalAuth.mockResolvedValue(member);
    const p = await actions.getPortalTask("t1");
    if (p.ok) expect(p.comments.map((c) => c.mine)).toEqual([false, false]);
  });

  it("movePortalTaskToSubproject checks the task, moves it and revalidates the project page", async () => {
    t.moveAgencyTaskToSubproject.mockReset().mockResolvedValue(undefined); // an earlier test leaves a rejection behind
    expect(await actions.movePortalTaskToSubproject("t1", "s2")).toEqual({ ok: true });
    expect(assertProjectTask).toHaveBeenCalledWith("agA", "t1");
    expect(t.moveAgencyTaskToSubproject).toHaveBeenCalledWith("agA", "t1", "s2", "u1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/projects/c1");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c1");
    t.moveAgencyTaskToSubproject.mockRejectedValueOnce(new AgencyTaskInputError("That sub-project has no columns yet"));
    expect(await actions.movePortalTaskToSubproject("t1", "s3")).toEqual({ ok: false, error: "That sub-project has no columns yet" });
  });

  it("getPortalTask returns the sub-project, siblings and extras, with Magnet shown as the agency brand", async () => {
    readAgencyTaskDetail.mockResolvedValueOnce({
      ...(await readAgencyTaskDetail()),
      task: { id: "t1", clientAccountId: "c1", title: "Ask Magnet Marketing" },
    });
    const r = await actions.getPortalTask("t1");
    if (!r.ok) throw new Error(r.error);
    expect(getAgencyBrand).toHaveBeenCalledWith("agA");
    expect(r.task.title).toBe("Ask Acme");
    expect(r.subproject).toEqual({ id: "s1", name: "Acme SEO" });
    expect(r.siblings).toEqual([
      { id: "s0", name: "Agency tasks" },
      { id: "s1", name: "Acme SEO" },
    ]);
    expect(r.extras).toEqual({ attachments: 2, subtasks: 3 });
  });

  it("listPortalTasks shows Magnet in titles and names as the agency brand", async () => {
    t.listAgencyTasks.mockResolvedValueOnce([{ id: "t1", title: "Magnet call", subprojectName: "MagnetOS", columnName: "To do" }]);
    const r = await actions.listPortalTasks({});
    if (!r.ok) throw new Error(r.error);
    expect(r.tasks[0]).toMatchObject({ title: "Acme call", subprojectName: "Acme", columnName: "To do" });
  });

  it("listPortalTasks applies a known sub-project and drops an unknown one", async () => {
    loadClientProject.mockResolvedValue({ projectId: "p", subprojects: [{ id: "s1", name: "Magnet SEO", position: 0, showOnReport: true, system: null }] });
    const ok = await actions.listPortalTasks({ clientAccountId: "c1", subprojectId: "s1" });
    if (!ok.ok) throw new Error(ok.error);
    expect(t.listAgencyTasks).toHaveBeenLastCalledWith("agA", expect.objectContaining({ clientAccountId: "c1", subprojectId: "s1" }));
    expect(ok.subprojects).toEqual([{ id: "s1", name: "Acme SEO" }]);
    const bad = await actions.listPortalTasks({ clientAccountId: "c1", subprojectId: "zzz" });
    if (!bad.ok) throw new Error(bad.error);
    expect(t.listAgencyTasks).toHaveBeenLastCalledWith("agA", expect.objectContaining({ subprojectId: undefined }));
    // no client: sp ignored, no project read
    loadClientProject.mockClear();
    await actions.listPortalTasks({ subprojectId: "s1" });
    expect(loadClientProject).not.toHaveBeenCalled();
    expect(t.listAgencyTasks).toHaveBeenLastCalledWith("agA", expect.objectContaining({ subprojectId: undefined }));
  });

  it("listPortalTasks treats a stale or foreign client as no client filter", async () => {
    loadClientProject.mockRejectedValueOnce(new AgencyTaskNotFound());
    t.listAgencyTasks.mockResolvedValueOnce([{ id: "t1", title: "Call", subprojectName: "SEO", columnName: "To do" }]);
    const r = await actions.listPortalTasks({ clientAccountId: "other-agency-client", subprojectId: "s1" });
    if (!r.ok) throw new Error(r.error);
    expect(t.listAgencyTasks).toHaveBeenLastCalledWith("agA", expect.objectContaining({ clientAccountId: undefined, subprojectId: undefined }));
    expect(r).toMatchObject({ clientAccountId: null, subprojectId: null, subprojects: [] });
    expect(r.tasks).toHaveLength(1);
    // Other errors still fail
    loadClientProject.mockRejectedValueOnce(new Error("db down"));
    expect(await actions.listPortalTasks({ clientAccountId: "c1" })).toEqual({ ok: false, error: "Something went wrong." });
  });

  it("portal task code never queues email or notifications", () => {
    const root = path.resolve(__dirname, "../../..");
    const files = [
      path.join(root, "src/actions/portal-tasks.ts"),
      ...fs.readdirSync(path.join(root, "src/lib/agency-tasks"), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(root, "src/lib/agency-tasks", e.name)),
    ];
    expect(files.length).toBeGreaterThan(4);
    for (const f of files) expect([f, /queueEmail|createNotification|createReminder|sendEmail|whatsapp/i.test(fs.readFileSync(f, "utf8"))]).toEqual([f, false]);
  });
});
