// Client project core (ensure, load a sub-project board, asserts) against a real platform_* database
// with the canary agencies.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const PREFIX = "CANARY_TASKS_TEST_";
jest.setTimeout(60000); // remote database over a tunnel

run("agency board core against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, b: typeof import("../board"), pr: typeof import("../project");
  let A: string, B: string, aClient: string, userId: string;
  // Projects/subprojects that existed before the tests; never deleted.
  const createdProjects: string[] = [];
  const hiddenRefIds: string[] = [];
  let preexistingProjectIds = new Set<string>();

  async function wipeBoardsOf(clientId: string) {
    // Sub-projects (and their tasks/columns, by cascade) on projects this test made; never a project it didn't make.
    if (clientId && createdProjects.length) await prisma.subproject.deleteMany({ where: { projectId: { in: createdProjects }, project: { clientAccountId: clientId } } });
    await prisma.subproject.deleteMany({ where: { name: { startsWith: PREFIX } } });
    for (const id of createdProjects.filter(Boolean)) await prisma.project.deleteMany({ where: { id } });
  }

  async function cleanup() {
    await prisma.task.deleteMany({ where: { title: { startsWith: PREFIX } } });
    await prisma.clientWorkHidden.deleteMany({ where: { kind: "TASK", refId: { in: hiddenRefIds } } });
    await wipeBoardsOf(aClient);
  }

  async function addTask(projectId: string, subprojectId: string, columnId: string, title: string) {
    return prisma.task.create({ data: { title: `${PREFIX}${title}`, position: 0, columnId, projectId, subprojectId, creatorId: userId } });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    b = await import("../board");
    pr = await import("../project");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    userId = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    // A client of A with no project yet, so the test creates (and later removes) it.
    const clients = await prisma.clientAccount.findMany({ where: { agencyId: A }, select: { id: true } });
    const withProject = new Set((await prisma.project.findMany({ where: { clientAccountId: { in: clients.map((c: { id: string }) => c.id) } }, select: { clientAccountId: true } })).map((p: { clientAccountId: string }) => p.clientAccountId));
    const free = clients.find((c: { id: string }) => !withProject.has(c.id));
    if (free) aClient = free.id;
    else {
      aClient = (await prisma.clientAccount.create({ data: { businessName: `${PREFIX}client`, agencyId: A } })).id;
    }
    preexistingProjectIds = new Set((await prisma.project.findMany({ select: { id: true } })).map((p: { id: string }) => p.id));
  });

  afterAll(async () => {
    if (!prisma) return;
    await cleanup();
    await prisma.project.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await prisma.clientAccount.deleteMany({ where: { businessName: `${PREFIX}client` } });
    await prisma.$disconnect();
  });

  let board: { projectId: string; subprojectId: string };
  const ensure = async (agency: string, client: string) => {
    const e = await pr.ensureClientProject(agency, client, userId);
    return { projectId: e.projectId, subprojectId: e.firstSubprojectId };
  };

  it("creates project and Agency tasks sub-project with To Do, In Progress, Done once", async () => {
    const [x, y] = await Promise.all([ensure(A, aClient), ensure(A, aClient)]);
    expect(x).toEqual(y);
    board = x;
    if (!preexistingProjectIds.has(x.projectId)) createdProjects.push(x.projectId);
    const cols = await prisma.column.findMany({ where: { subprojectId: x.subprojectId }, orderBy: { position: "asc" } });
    expect(cols.map((c: { name: string; isDone: boolean }) => [c.name, c.isDone])).toEqual([["To Do", false], ["In Progress", false], ["Done", true]]);
    const project = await prisma.project.findUniqueOrThrow({ where: { id: x.projectId } });
    expect(project).toMatchObject({ status: "IN_PROGRESS", kind: "CLIENT", agencyId: A });
    expect(await prisma.subproject.count({ where: { projectId: x.projectId } })).toBe(1);
    expect(await prisma.subproject.findUniqueOrThrow({ where: { id: x.subprojectId } })).toMatchObject({ name: "Agency tasks", showOnReport: true });
    expect((await pr.loadClientProject(A, aClient)).subprojects.map((s) => s.id)).toEqual([x.subprojectId]);
  });

  it("agency B can't reach agency A's sub-project, column or task", async () => {
    const col = await prisma.column.findFirstOrThrow({ where: { subprojectId: board.subprojectId } });
    const t = await addTask(board.projectId, board.subprojectId, col.id, "a-task");
    await expect(pr.assertProjectTask(B, t.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.assertProjectColumn(B, col.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.assertProjectSubproject(B, board.subprojectId)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.ensureClientProject(B, aClient, userId)).rejects.toThrow();
    await expect(pr.loadClientProject(B, aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect(await pr.assertProjectTask(A, t.id)).toEqual({ projectId: board.projectId, subprojectId: board.subprojectId, clientAccountId: aClient });
    expect(await pr.assertProjectColumn(A, col.id)).toEqual({ projectId: board.projectId, subprojectId: board.subprojectId, clientAccountId: aClient });
  });

  it("loadSubprojectBoard returns columns with tasks, counts and onReport", async () => {
    const cols = await prisma.column.findMany({ where: { subprojectId: board.subprojectId }, orderBy: { position: "asc" } });
    const t1 = await addTask(board.projectId, board.subprojectId, cols[0].id, "hidden");
    await prisma.comment.create({ data: { content: "hi", taskId: t1.id, authorId: userId } });
    await prisma.taskLink.create({ data: { url: "https://x.test", taskId: t1.id } });
    await prisma.taskLink.create({ data: { url: "https://y.test", taskId: t1.id } });
    hiddenRefIds.push(t1.id);
    await prisma.clientWorkHidden.create({ data: { clientAccountId: aClient, kind: "TASK", refId: t1.id, hiddenById: userId } });
    const loaded = await pr.loadSubprojectBoard(A, board.subprojectId, aClient);
    expect(loaded.projectId).toBe(board.projectId);
    expect(loaded.columns.map((c) => c.name)).toEqual(["To Do", "In Progress", "Done"]);
    const row = loaded.columns[0].tasks.find((t) => t.id === t1.id)!;
    expect(row).toMatchObject({ commentCount: 1, linkCount: 2, onReport: false, columnId: cols[0].id });
  });

  it("a team-made sub-project is shared: reachable, but its tasks stay on its own board", async () => {
    const sub = await prisma.subproject.create({ data: { name: `${PREFIX}team`, projectId: board.projectId, position: 5 } });
    const col = await prisma.column.create({ data: { name: "Team col", position: 0, projectId: board.projectId, subprojectId: sub.id } });
    const t = await addTask(board.projectId, sub.id, col.id, "team-task");
    expect(await pr.assertProjectTask(A, t.id)).toEqual({ projectId: board.projectId, subprojectId: sub.id, clientAccountId: aClient });
    expect(await pr.assertProjectColumn(A, col.id)).toEqual({ projectId: board.projectId, subprojectId: sub.id, clientAccountId: aClient });
    const loaded = await pr.loadSubprojectBoard(A, board.subprojectId, aClient);
    expect(loaded.columns.flatMap((c) => c.tasks).some((x) => x.id === t.id)).toBe(false);
    const own = await pr.loadSubprojectBoard(A, sub.id, aClient);
    expect(own.columns.flatMap((c) => c.tasks).map((x) => x.id)).toEqual([t.id]);
    await prisma.subproject.delete({ where: { id: sub.id } });
  });

  it("a project whose only sub-project the team deleted gets a new one on the next ensure", async () => {
    const col = await prisma.column.findFirstOrThrow({ where: { subprojectId: board.subprojectId } });
    const old = await addTask(board.projectId, board.subprojectId, col.id, "old");
    await prisma.subproject.delete({ where: { id: board.subprojectId } });
    await expect(pr.assertProjectTask(A, old.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect((await pr.loadClientProject(A, aClient)).subprojects.map((s) => s.id)).toEqual(["virtual"]);
    const again = await ensure(A, aClient);
    expect(again.projectId).toBe(board.projectId);
    expect(again.subprojectId).not.toBe(board.subprojectId);
    board = again;
  });

  it("loadSubprojectBoard refuses another agency's client and a made-up id", async () => {
    await expect(pr.loadSubprojectBoard(B, board.subprojectId, aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.loadSubprojectBoard(B, "virtual", aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.loadSubprojectBoard(A, "virtual", "no-such-client")).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pr.loadSubprojectBoard(A, "no-such-subproject", aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
  });

  it("a project with no sub-project shows the virtual one with three virtual columns", async () => {
    await prisma.subproject.deleteMany({ where: { projectId: board.projectId } });
    const before = await prisma.subproject.count({ where: { projectId: board.projectId } });
    const project = await pr.loadClientProject(A, aClient);
    expect(project.subprojects).toEqual([{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }]);
    const loaded = await pr.loadSubprojectBoard(A, project.subprojects[0].id, aClient);
    expect(loaded.projectId).toBeNull();
    expect(loaded.subprojectId).toBeNull();
    expect(loaded.columns.map((c) => [c.id, c.name, c.isDone, c.tasks.length])).toEqual([
      ["virtual:0", "To Do", false, 0],
      ["virtual:1", "In Progress", false, 0],
      ["virtual:2", "Done", true, 0],
    ]);
    expect(await prisma.subproject.count({ where: { projectId: board.projectId } })).toBe(before);
  });

  it("reuses a team-made project and its first sub-project, adding nothing", async () => {
    // A second client of A with a team-made project and a team subproject.
    const client = await prisma.clientAccount.create({ data: { businessName: `${PREFIX}client`, agencyId: A } });
    const project = await prisma.project.create({ data: { name: `${PREFIX}teamproj`, ownerId: userId, kind: "CLIENT", status: "IN_PROGRESS", clientAccountId: client.id, agencyId: A } });
    createdProjects.push(project.id);
    const team = await prisma.subproject.create({ data: { name: `${PREFIX}team2`, projectId: project.id, position: 0 } });
    const got = await ensure(A, client.id);
    expect(got).toEqual({ projectId: project.id, subprojectId: team.id });
    expect(await prisma.subproject.count({ where: { projectId: project.id } })).toBe(1);
  });
});
