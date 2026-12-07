// The client's project (every sub-project shared with the agency) against a real platform_* database
// with the canary agencies and Magnet as a regular agency. Runs only when TENANT_TEST_DATABASE_URL is
// set; skipped otherwise. Rows use the CANARY_SP_TEST_ prefix and are removed in afterAll.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_SP_TEST_";
const MAGNET = "agency_magnet";
jest.setTimeout(180000);

run("client project scope against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, pr: typeof import("../project"), t: typeof import("../tasks"), b: typeof import("../board");
  let A: string, B: string, aClient: string, aOther: string, bClient: string, u: string;
  let houseProjectId = "";

  async function cleanup() {
    const clients = await prisma.clientAccount.findMany({ where: { businessName: { startsWith: P } }, select: { id: true } });
    const cids = clients.map((c: { id: string }) => c.id);
    const projects = await prisma.project.findMany({
      where: { OR: [{ clientAccountId: { in: cids } }, { name: { startsWith: P } }] },
      select: { id: true },
    });
    const pids = projects.map((x: { id: string }) => x.id);
    await prisma.activityLog.deleteMany({ where: { projectId: { in: pids } } });
    const tasks = await prisma.task.findMany({ where: { projectId: { in: pids } }, select: { id: true } });
    await prisma.clientWorkHidden.deleteMany({ where: { kind: "TASK", refId: { in: tasks.map((x: { id: string }) => x.id) } } });
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.column.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.subproject.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.project.deleteMany({ where: { id: { in: pids } } });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    pr = await import("../project");
    t = await import("../tasks");
    b = await import("../board");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    await prisma.agency.findUniqueOrThrow({ where: { id: MAGNET } });
    u = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    await cleanup(); // leftovers from a failed run
    await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
    aClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-a`, agencyId: A } })).id;
    aOther = (await prisma.clientAccount.create({ data: { businessName: `${P}other-a`, agencyId: A } })).id;
    bClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-b`, agencyId: B } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      await cleanup();
      await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  const cols = (sub: string) => prisma.column.findMany({ where: { subprojectId: sub }, orderBy: { position: "asc" } });
  const order = async (colId: string) =>
    (await prisma.task.findMany({ where: { columnId: colId }, orderBy: { position: "asc" }, select: { title: true, position: true } })).map(
      (x: { title: string; position: number }) => `${x.position}:${x.title.replace(P, "")}`,
    );
  const teamSub = async (projectId: string, name: string, extra: object = {}) => {
    const last = await prisma.subproject.aggregate({ where: { projectId }, _max: { position: true } });
    const sub = await prisma.subproject.create({ data: { name: `${P}${name}`, projectId, position: (last._max.position ?? -1) + 1, ...extra } });
    const col = await prisma.column.create({ data: { name: "Backlog", position: 0, projectId, subprojectId: sub.id } });
    return { sub, col };
  };

  it("loadClientProject with no project returns the virtual Agency tasks", async () => {
    expect(await pr.loadClientProject(A, aClient)).toEqual({
      projectId: null,
      subprojects: [{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }],
    });
    const board = await pr.loadSubprojectBoard(A, "virtual", aClient);
    expect(board.projectId).toBeNull();
    expect(board.columns.map((c) => [c.id, c.name, c.isDone])).toEqual([
      ["virtual:0", "To do", false],
      ["virtual:1", "Doing", false],
      ["virtual:2", "Done", true],
    ]);
    expect(board.columns.map((c) => c.color)).toEqual([b.DEFAULT_COLUMN_COLOR, b.DEFAULT_COLUMN_COLOR, b.DEFAULT_COLUMN_COLOR]);
    expect(await prisma.project.count({ where: { clientAccountId: aClient } })).toBe(0);
    await expect(pr.loadClientProject(B, aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.loadSubprojectBoard(B, "virtual", aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
  });

  it("ensureClientProject twice in parallel makes one project and one Agency tasks sub-project", async () => {
    const [x, y] = await Promise.all([pr.ensureClientProject(A, aClient, u), pr.ensureClientProject(A, aClient, u)]);
    expect(x).toEqual(y);
    expect(await prisma.project.count({ where: { clientAccountId: aClient } })).toBe(1);
    const subs = await prisma.subproject.findMany({ where: { projectId: x.projectId } });
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ id: x.firstSubprojectId, name: "Agency tasks", showOnReport: true });
    expect((await cols(x.firstSubprojectId)).map((c: { name: string; isDone: boolean }) => [c.name, c.isDone])).toEqual([
      ["To do", false],
      ["Doing", false],
      ["Done", true],
    ]);
    expect(await prisma.project.findUniqueOrThrow({ where: { id: x.projectId } })).toMatchObject({ kind: "CLIENT", status: "IN_PROGRESS", agencyId: A });
    expect(await pr.loadClientProject(A, aClient)).toEqual({
      projectId: x.projectId,
      subprojects: [{ id: x.firstSubprojectId, name: "Agency tasks", position: 0, showOnReport: true, system: null }],
    });
  });

  it("a team-made sub-project is listed and its task is reachable", async () => {
    const { projectId, firstSubprojectId } = await pr.ensureClientProject(A, aClient, u);
    const { sub, col } = await teamSub(projectId, "seo");
    const task = await prisma.task.create({ data: { title: `${P}team-task`, position: 0, columnId: col.id, projectId, subprojectId: sub.id, creatorId: u } });
    const loaded = await pr.loadClientProject(A, aClient);
    expect(loaded.subprojects.map((s) => s.id)).toEqual([firstSubprojectId, sub.id]);
    expect(loaded.subprojects[1]).toEqual({ id: sub.id, name: `${P}seo`, position: 1, showOnReport: false, system: null });
    expect(await pr.assertProjectTask(A, task.id)).toEqual({ clientAccountId: aClient, projectId, subprojectId: sub.id });
    expect(await pr.assertProjectColumn(A, col.id)).toEqual({ clientAccountId: aClient, projectId, subprojectId: sub.id });
    expect(await pr.assertProjectSubproject(A, sub.id)).toEqual({ clientAccountId: aClient, projectId, system: null });
    const board = await pr.loadSubprojectBoard(A, sub.id, aClient);
    expect(board).toMatchObject({ projectId, subprojectId: sub.id });
    expect(board.columns.flatMap((c) => c.tasks.map((x) => x.id))).toEqual([task.id]);
    // Each column carries its stored colour.
    await prisma.column.update({ where: { id: col.id }, data: { color: "#ef4444" } });
    expect((await pr.loadSubprojectBoard(A, sub.id, aClient)).columns.find((c) => c.id === col.id)?.color).toBe("#ef4444");
    // The same sub-project through another client of the same agency is refused.
    await expect(pr.loadSubprojectBoard(A, sub.id, aOther)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
  });

  it("a house project with no client isn't reachable, even for Magnet", async () => {
    const project = await prisma.project.create({ data: { name: `${P}house`, ownerId: u, kind: "CLIENT", status: "IN_PROGRESS", agencyId: MAGNET, clientAccountId: null } });
    houseProjectId = project.id;
    const sub = await prisma.subproject.create({ data: { name: `${P}house-sub`, projectId: project.id, position: 0 } });
    const col = await prisma.column.create({ data: { name: "To do", position: 0, projectId: project.id, subprojectId: sub.id } });
    const task = await prisma.task.create({ data: { title: `${P}house-task`, position: 0, columnId: col.id, projectId: project.id, subprojectId: sub.id, creatorId: u } });
    const nf = b.AgencyTaskNotFound;
    await expect(pr.assertProjectTask(MAGNET, task.id)).rejects.toBeInstanceOf(nf);
    await expect(pr.assertProjectColumn(MAGNET, col.id)).rejects.toBeInstanceOf(nf);
    await expect(pr.assertProjectSubproject(MAGNET, sub.id)).rejects.toBeInstanceOf(nf);
    expect((await t.listAgencyTasks(MAGNET, { includeDone: true })).some((r) => r.id === task.id)).toBe(false);
  });

  it("Canary B can't reach Canary A's sub-project, column or task", async () => {
    const { projectId, firstSubprojectId } = await pr.ensureClientProject(A, aClient, u);
    const [todo] = await cols(firstSubprojectId);
    const task = await t.createAgencyTask(A, aClient, todo.id, { title: `${P}secret` }, u);
    const nf = b.AgencyTaskNotFound;
    await expect(pr.assertProjectTask(B, task.id)).rejects.toBeInstanceOf(nf);
    await expect(pr.assertProjectColumn(B, todo.id)).rejects.toBeInstanceOf(nf);
    await expect(pr.assertProjectSubproject(B, firstSubprojectId)).rejects.toBeInstanceOf(nf);
    await expect(pr.loadSubprojectBoard(B, firstSubprojectId, aClient)).rejects.toBeInstanceOf(nf);
    await expect(pr.ensureClientProject(B, aClient, u)).rejects.toBeInstanceOf(nf);
    await expect(t.createAgencyTask(B, aClient, todo.id, { title: `${P}x` }, u)).rejects.toBeInstanceOf(nf);
    await expect(t.moveAgencyTaskToSubproject(B, task.id, firstSubprojectId, u)).rejects.toBeInstanceOf(nf);
    // B's own client with B's column can't be used to write into A's project either.
    const bProj = await pr.ensureClientProject(B, bClient, u);
    await expect(t.createAgencyTask(B, bClient, todo.id, { title: `${P}x` }, u)).rejects.toBeInstanceOf(nf);
    await expect(t.moveAgencyTaskToSubproject(A, task.id, bProj.firstSubprojectId, u)).rejects.toBeInstanceOf(nf);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ projectId, subprojectId: firstSubprojectId, columnId: todo.id });
  });

  it("moveAgencyTaskToSubproject lands last in the target's first column and keeps the source contiguous", async () => {
    const { projectId, firstSubprojectId } = await pr.ensureClientProject(A, aClient, u);
    const [todo] = await cols(firstSubprojectId);
    await prisma.task.deleteMany({ where: { columnId: todo.id } }); // start clean
    const ids: Record<string, string> = {};
    for (const n of ["m1", "m2", "m3"]) ids[n] = (await t.createAgencyTask(A, aClient, todo.id, { title: `${P}${n}` }, u)).id;
    const { sub, col } = await teamSub(projectId, "web");
    await prisma.column.create({ data: { name: "Later", position: 1, projectId, subprojectId: sub.id } });
    await prisma.task.create({ data: { title: `${P}w0`, position: 0, columnId: col.id, projectId, subprojectId: sub.id, creatorId: u } });

    await t.moveAgencyTaskToSubproject(A, ids.m2, sub.id, u);
    expect(await order(todo.id)).toEqual(["0:m1", "1:m3"]);
    expect(await order(col.id)).toEqual(["0:w0", "1:m2"]);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: ids.m2 } })).toMatchObject({ subprojectId: sub.id, columnId: col.id, projectId });
    expect(await prisma.activityLog.count({ where: { taskId: ids.m2, type: "TASK_MOVED" } })).toBeGreaterThan(0);

    // A target column with a gap (team-side deletes leave them): the task still lands after the last one.
    const gap = await teamSub(projectId, "gap");
    await prisma.task.create({ data: { title: `${P}g0`, position: 0, columnId: gap.col.id, projectId, subprojectId: gap.sub.id, creatorId: u } });
    await prisma.task.create({ data: { title: `${P}g2`, position: 2, columnId: gap.col.id, projectId, subprojectId: gap.sub.id, creatorId: u } });
    await t.moveAgencyTaskToSubproject(A, ids.m3, gap.sub.id, u);
    expect(await order(gap.col.id)).toEqual(["0:g0", "2:g2", "3:m3"]);
    expect(await order(todo.id)).toEqual(["0:m1"]);

    // Another client's sub-project (same agency) is refused, and nothing moves.
    const other = await pr.ensureClientProject(A, aOther, u);
    await expect(t.moveAgencyTaskToSubproject(A, ids.m1, other.firstSubprojectId, u)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect(await order(todo.id)).toEqual(["0:m1"]);
  });

  it("system is set for client requests, email tasks and meeting notes sub-projects", async () => {
    const { projectId } = await pr.ensureClientProject(A, aClient, u);
    const cr = await teamSub(projectId, "requests", { isClientRequests: true });
    const em = await teamSub(projectId, "email", { isEmailTasks: true });
    const mn = await teamSub(projectId, "meetings", { isMeetingNotes: true });
    const subs = new Map((await pr.loadClientProject(A, aClient)).subprojects.map((s) => [s.id, s.system]));
    expect(subs.get(cr.sub.id)).toBe("client-requests");
    expect(subs.get(em.sub.id)).toBe("email-tasks");
    expect(subs.get(mn.sub.id)).toBe("meeting-notes");
    expect((await pr.assertProjectSubproject(A, cr.sub.id)).system).toBe("client-requests");
  });

  it("listAgencyTasks rows carry the sub-project and filter by it", async () => {
    const { projectId, firstSubprojectId } = await pr.ensureClientProject(A, aClient, u);
    const web = (await prisma.subproject.findFirstOrThrow({ where: { projectId, name: `${P}web` } })).id;
    const rows = await t.listAgencyTasks(A, { clientAccountId: aClient });
    const m2 = rows.find((r) => r.title === `${P}m2`)!;
    expect(m2).toMatchObject({ subprojectId: web, subprojectName: `${P}web` });
    expect(rows.find((r) => r.title === `${P}m1`)).toMatchObject({ subprojectId: firstSubprojectId, subprojectName: "Agency tasks" });
    const onlyWeb = await t.listAgencyTasks(A, { clientAccountId: aClient, subprojectId: web });
    expect(onlyWeb.length).toBeGreaterThan(0);
    expect(onlyWeb.every((r) => r.subprojectId === web)).toBe(true);
    expect(await t.listAgencyTasks(B, { subprojectId: web })).toEqual([]);
  });

  it("task detail has its sub-project, the siblings and the team extras counts", async () => {
    const { detail } = { detail: await import("../detail") };
    const { projectId } = await pr.ensureClientProject(A, aClient, u);
    const web = await prisma.subproject.findFirstOrThrow({ where: { projectId, name: `${P}web` } });
    const m2 = await prisma.task.findFirstOrThrow({ where: { title: `${P}m2`, projectId } });
    await prisma.subtask.create({ data: { title: "s1", position: 0, taskId: m2.id } });
    await prisma.subtask.create({ data: { title: "s2", position: 1, taskId: m2.id } });
    await prisma.attachment.create({ data: { filename: "f", originalName: "f.txt", mimeType: "text/plain", size: 1, url: "/x", taskId: m2.id, uploadedById: u } });
    const d = await detail.readAgencyTaskDetail(A, m2.id);
    expect(d.subproject).toEqual({ id: web.id, name: `${P}web` });
    const subs = await prisma.subproject.findMany({ where: { projectId }, orderBy: { position: "asc" }, select: { id: true, name: true } });
    expect(d.siblings).toEqual(subs);
    expect(d.extras).toEqual({ attachments: 1, subtasks: 2 });
    await expect(detail.readAgencyTaskDetail(B, m2.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect(houseProjectId).not.toBe("");
  });
});
