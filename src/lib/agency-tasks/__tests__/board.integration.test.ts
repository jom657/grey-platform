// Agency board core against a real platform_* database with the canary agencies.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const PREFIX = "CANARY_TASKS_TEST_";
jest.setTimeout(60000); // remote database over a tunnel

run("agency board core against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, b: typeof import("../board");
  let A: string, B: string, aClient: string, userId: string;
  // Projects/subprojects that existed before the tests; never deleted.
  const createdProjects: string[] = [];
  const hiddenRefIds: string[] = [];
  let preexistingProjectIds = new Set<string>();

  async function wipeBoardsOf(clientId: string) {
    // Boards (and their tasks/columns, by cascade) on this client's project; never the project itself unless we made it.
    if (clientId) await prisma.subproject.deleteMany({ where: { isAgencyBoard: true, project: { clientAccountId: clientId } } });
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

  it("creates project and Tasks board with To do, Doing, Done once", async () => {
    const [x, y] = await Promise.all([b.ensureAgencyBoard(A, aClient, userId), b.ensureAgencyBoard(A, aClient, userId)]);
    expect(x).toEqual(y);
    board = x;
    if (!preexistingProjectIds.has(x.projectId)) createdProjects.push(x.projectId);
    const cols = await prisma.column.findMany({ where: { subprojectId: x.subprojectId }, orderBy: { position: "asc" } });
    expect(cols.map((c: { name: string; isDone: boolean }) => [c.name, c.isDone])).toEqual([["To do", false], ["Doing", false], ["Done", true]]);
    const project = await prisma.project.findUniqueOrThrow({ where: { id: x.projectId } });
    expect(project).toMatchObject({ status: "IN_PROGRESS", kind: "CLIENT", agencyId: A });
    expect(await prisma.subproject.count({ where: { projectId: x.projectId, isAgencyBoard: true } })).toBe(1);
    expect(await b.findAgencyBoard(A, aClient)).toEqual(x);
  });

  it("agency B can't reach agency A's board, column or task", async () => {
    const col = await prisma.column.findFirstOrThrow({ where: { subprojectId: board.subprojectId } });
    const t = await addTask(board.projectId, board.subprojectId, col.id, "a-task");
    await expect(b.assertAgencyBoardTask(B, t.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(b.assertAgencyBoardColumn(B, col.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(b.ensureAgencyBoard(B, aClient, userId)).rejects.toThrow();
    expect(await b.findAgencyBoard(B, aClient)).toBeNull();
    expect(await b.assertAgencyBoardTask(A, t.id)).toEqual({ taskId: t.id, projectId: board.projectId, subprojectId: board.subprojectId, clientAccountId: aClient, columnId: col.id });
    expect(await b.assertAgencyBoardColumn(A, col.id)).toEqual({ columnId: col.id, projectId: board.projectId, subprojectId: board.subprojectId, clientAccountId: aClient });
  });

  it("loadAgencyBoard returns columns with tasks, counts and onReport", async () => {
    const cols = await prisma.column.findMany({ where: { subprojectId: board.subprojectId }, orderBy: { position: "asc" } });
    const t1 = await addTask(board.projectId, board.subprojectId, cols[0].id, "hidden");
    await prisma.comment.create({ data: { content: "hi", taskId: t1.id, authorId: userId } });
    await prisma.taskLink.create({ data: { url: "https://x.test", taskId: t1.id } });
    await prisma.taskLink.create({ data: { url: "https://y.test", taskId: t1.id } });
    hiddenRefIds.push(t1.id);
    await prisma.clientWorkHidden.create({ data: { clientAccountId: aClient, kind: "TASK", refId: t1.id, hiddenById: userId } });
    const loaded = await b.loadAgencyBoard(A, aClient);
    expect(loaded.projectId).toBe(board.projectId);
    expect(loaded.columns.map((c) => c.name)).toEqual(["To do", "Doing", "Done"]);
    const row = loaded.columns[0].tasks.find((t) => t.id === t1.id)!;
    expect(row).toMatchObject({ commentCount: 1, linkCount: 2, onReport: false, columnId: cols[0].id });
  });

  it("a task on a team-only subproject is not reachable", async () => {
    const sub = await prisma.subproject.create({ data: { name: `${PREFIX}team`, projectId: board.projectId, position: 5 } });
    const col = await prisma.column.create({ data: { name: "Team col", position: 0, projectId: board.projectId, subprojectId: sub.id } });
    const t = await addTask(board.projectId, sub.id, col.id, "team-task");
    await expect(b.assertAgencyBoardTask(A, t.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(b.assertAgencyBoardColumn(A, col.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    const loaded = await b.loadAgencyBoard(A, aClient);
    expect(loaded.columns.flatMap((c) => c.tasks).some((x) => x.id === t.id)).toBe(false);
  });

  it("a board the team deleted is recreated on the next ensure", async () => {
    const col = await prisma.column.findFirstOrThrow({ where: { subprojectId: board.subprojectId } });
    const old = await addTask(board.projectId, board.subprojectId, col.id, "old");
    await prisma.subproject.delete({ where: { id: board.subprojectId } });
    await expect(b.assertAgencyBoardTask(A, old.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect(await b.findAgencyBoard(A, aClient)).toBeNull();
    const again = await b.ensureAgencyBoard(A, aClient, userId);
    expect(again.projectId).toBe(board.projectId);
    expect(again.subprojectId).not.toBe(board.subprojectId);
  });

  it("loadAgencyBoard refuses another agency's client and a made-up id", async () => {
    await expect(b.loadAgencyBoard(B, aClient)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(b.loadAgencyBoard(A, "no-such-client")).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
  });

  it("loadAgencyBoard shows three virtual columns before any task", async () => {
    await prisma.subproject.deleteMany({ where: { isAgencyBoard: true, projectId: board.projectId } });
    const before = await prisma.subproject.count({ where: { projectId: board.projectId } });
    const loaded = await b.loadAgencyBoard(A, aClient);
    expect(loaded.projectId).toBeNull();
    expect(loaded.subprojectId).toBeNull();
    expect(loaded.columns.map((c) => [c.id, c.name, c.isDone, c.tasks.length])).toEqual([
      ["virtual:0", "To do", false, 0],
      ["virtual:1", "Doing", false, 0],
      ["virtual:2", "Done", true, 0],
    ]);
    expect(await prisma.subproject.count({ where: { projectId: board.projectId } })).toBe(before);
  });

  it("reuses a team-made project and adds only the board", async () => {
    // A second client of A with a team-made project and a team subproject.
    const client = await prisma.clientAccount.create({ data: { businessName: `${PREFIX}client`, agencyId: A } });
    const project = await prisma.project.create({ data: { name: `${PREFIX}teamproj`, ownerId: userId, kind: "CLIENT", status: "IN_PROGRESS", clientAccountId: client.id, agencyId: A } });
    createdProjects.push(project.id);
    await prisma.subproject.create({ data: { name: `${PREFIX}team2`, projectId: project.id, position: 0 } });
    const got = await b.ensureAgencyBoard(A, client.id, userId);
    expect(got.projectId).toBe(project.id);
    const subs = await prisma.subproject.findMany({ where: { projectId: project.id } });
    expect(subs).toHaveLength(2);
    expect(subs.filter((s: { isAgencyBoard: boolean }) => s.isAgencyBoard)).toHaveLength(1);
  });
});
