// Agency task writes against a real platform_* database with the canary agencies.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_TASKWRITE_TEST_";
jest.setTimeout(120000);

run("agency task writes against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, t: typeof import("../tasks"), b: typeof import("../board"), pr: typeof import("../project");
  let A: string, B: string, aClient: string, bClient: string, u: string, other: string;
  const NOW = new Date("2026-12-10T12:00:00Z");

  async function cleanup() {
    const tasks = await prisma.task.findMany({ where: { title: { startsWith: P } }, select: { id: true } });
    const ids = tasks.map((x: { id: string }) => x.id);
    await prisma.clientWorkHidden.deleteMany({ where: { kind: "TASK", refId: { in: ids } } });
    await prisma.activityLog.deleteMany({ where: { OR: [{ taskId: { in: ids } }, { metadata: { contains: P } }] } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } }); // comments and links cascade
    await prisma.project.deleteMany({ where: { clientAccountId: { in: [aClient, bClient, other].filter(Boolean) } } });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    t = await import("../tasks");
    b = await import("../board");
    pr = await import("../project");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    u = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    // Own clients (never shared with other suites running in parallel); removed in afterAll.
    aClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-a`, agencyId: A } })).id;
    bClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-b`, agencyId: B } })).id;
    // A second client of A for the client filter.
    other = (await prisma.clientAccount.create({ data: { businessName: `${P}other`, agencyId: A } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await cleanup();
    await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
    await prisma.$disconnect();
  });

  const track = async (agency: string, client: string) => {
    const e = await pr.ensureClientProject(agency, client, u);
    return { projectId: e.projectId, subprojectId: e.firstSubprojectId };
  };
  const cols = async (sub: string) => prisma.column.findMany({ where: { subprojectId: sub }, orderBy: { position: "asc" } });
  const positions = async (colId: string) => (await prisma.task.findMany({ where: { columnId: colId }, orderBy: { position: "asc" }, select: { title: true, position: true } }));

  it("creates on a virtual column, making the board", async () => {
    expect((await pr.loadClientProject(A, aClient)).projectId).toBeNull();
    const { id } = await t.createAgencyTask(A, aClient, "virtual:0", { title: `  ${P}one  ` }, u);
    const board = await track(A, aClient);
    const c = await cols(board.subprojectId);
    const row = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(row.title).toBe(`${P}one`);
    expect(row.columnId).toBe(c[0].id);
    expect(await prisma.activityLog.count({ where: { taskId: id, type: "TASK_CREATED", userId: u } })).toBe(1);
    await expect(t.createAgencyTask(A, aClient, "virtual:0", { title: "   " }, u)).rejects.toThrow();
    await expect(t.createAgencyTask(A, aClient, "virtual:0", { title: "x".repeat(201) }, u)).rejects.toThrow();
  });

  it("adds a list in bulk, skips repeats, and never reaches another agency's client", async () => {
    const jan = new Date("2027-01-15T00:00:00.000Z");
    const feb = new Date("2027-02-15T00:00:00.000Z");
    const list = t.cleanBulkTasks([
      { title: `${P}bulk blog`, dueDate: jan, priority: "HIGH", description: " monthly " },
      { title: `${P}bulk blog`, dueDate: feb },
      { title: `${P}BULK blog`, dueDate: jan }, // same title and day as row 1: skipped
      { title: `${P}bulk audit` },
    ]);
    // `other` has no project yet: the board is made by the bulk write.
    expect(await t.createAgencyTasks(A, other, "virtual:0", list, u)).toEqual({ created: 3, skipped: 1 });
    const rows = await prisma.task.findMany({ where: { title: { startsWith: `${P}bulk` }, project: { clientAccountId: other } }, orderBy: { position: "asc" } });
    expect(rows.map((r: { title: string }) => r.title)).toEqual([`${P}bulk blog`, `${P}bulk blog`, `${P}bulk audit`]);
    expect(rows[0]).toMatchObject({ priority: "HIGH", description: "monthly", creatorId: u });
    expect(rows[0].dueDate.toISOString()).toBe(jan.toISOString());
    expect(new Set(rows.map((r: { position: number }) => r.position)).size).toBe(3);
    expect(await prisma.activityLog.count({ where: { taskId: { in: rows.map((r: { id: string }) => r.id) }, type: "TASK_CREATED" } })).toBe(3);
    // Sending the same list again adds nothing.
    expect(await t.createAgencyTasks(A, other, rows[0].columnId, list, u)).toEqual({ created: 0, skipped: 4 });
    // A finished task no longer blocks a new one with the same title and day.
    await prisma.task.update({ where: { id: rows[2].id }, data: { completedAt: new Date() } });
    expect(await t.createAgencyTasks(A, other, rows[0].columnId, list, u)).toEqual({ created: 1, skipped: 3 });
    // Agency A can't write to B's client, by a virtual column or by A's own column id.
    await expect(t.createAgencyTasks(A, bClient, "virtual:0", list, u)).rejects.toThrow(b.AgencyTaskNotFound);
    await expect(t.createAgencyTasks(B, bClient, rows[0].columnId, list, u)).rejects.toThrow(b.AgencyTaskNotFound);
    expect(await prisma.task.count({ where: { title: { startsWith: `${P}bulk` }, project: { clientAccountId: bClient } } })).toBe(0);
    expect(() => t.cleanBulkTasks([{ title: "ok" }, { title: "  " }])).toThrow("Task 2: Give the task a title");
  });

  it("moves keep positions dense and Done sets completedAt", async () => {
    const board = await track(A, aClient);
    const [todo, , done] = await cols(board.subprojectId);
    await t.createAgencyTask(A, aClient, todo.id, { title: `${P}m1` }, u);
    const t2 = await t.createAgencyTask(A, aClient, todo.id, { title: `${P}m2` }, u);
    const t3 = await t.createAgencyTask(A, aClient, todo.id, { title: `${P}m3` }, u);
    // todo now holds "one", m1, m2, m3 -> move m2 to Done at 0; remaining dense 0..2
    await t.moveAgencyTask(A, t2.id, done.id, 0, u);
    expect((await positions(todo.id)).map((x: { position: number }) => x.position)).toEqual([0, 1, 2]);
    expect(await positions(done.id)).toEqual([{ title: `${P}m2`, position: 0 }]);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t2.id } })).completedAt).not.toBeNull();
    await t.moveAgencyTask(A, t2.id, todo.id, 99, u);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t2.id } })).completedAt).toBeNull();
    const after = await positions(todo.id);
    expect(after.map((x: { position: number }) => x.position)).toEqual([0, 1, 2, 3]);
    expect(after[3].title).toBe(`${P}m2`);
    await t.moveAgencyTask(A, t3.id, todo.id, 0, u); // within a column
    const re = await positions(todo.id);
    expect(re[0].title).toBe(`${P}m3`);
    expect(re.map((x: { position: number }) => x.position)).toEqual([0, 1, 2, 3]);
    expect(await positions(done.id)).toEqual([]);
  });

  it("refuses a move to another client's column", async () => {
    const aBoard = await track(A, aClient);
    const bBoard = await track(B, bClient);
    const [aTodo] = await cols(aBoard.subprojectId);
    const [bTodo] = await cols(bBoard.subprojectId);
    const task = await t.createAgencyTask(A, aClient, aTodo.id, { title: `${P}mv` }, u);
    await expect(t.moveAgencyTask(A, task.id, bTodo.id, 0, u)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    // Another client's project of the same agency is refused too.
    const oBoard = await track(A, other);
    const [oTodo] = await cols(oBoard.subprojectId);
    await expect(t.moveAgencyTask(A, task.id, oTodo.id, 0, u)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).columnId).toBe(aTodo.id);
  });

  it("updates fields and validates", async () => {
    const board = await track(A, aClient);
    const [todo] = await cols(board.subprojectId);
    const task = await t.createAgencyTask(A, aClient, todo.id, { title: `${P}up` }, u);
    const due = new Date("2026-12-12T00:00:00Z");
    await t.updateAgencyTask(A, task.id, { title: `${P}up2`, description: "d", priority: "HIGH", dueDate: due }, u);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ title: `${P}up2`, description: "d", priority: "HIGH", dueDate: due });
    await t.updateAgencyTask(A, task.id, { description: null, dueDate: null }, u);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ description: null, dueDate: null });
    await expect(t.updateAgencyTask(A, task.id, { description: "x".repeat(5001) }, u)).rejects.toThrow();
    expect(await prisma.activityLog.count({ where: { taskId: task.id, type: "TASK_PRIORITY_UPDATED" } })).toBe(1);
  });

  it("agency B can't update, move, delete, comment on or link agency A's task", async () => {
    const aBoard = await track(A, aClient);
    const bBoard = await track(B, bClient);
    const [aTodo, , aDone] = await cols(aBoard.subprojectId);
    const [bTodo] = await cols(bBoard.subprojectId);
    const task = await t.createAgencyTask(A, aClient, aTodo.id, { title: `${P}secret` }, u);
    const c = await t.addAgencyTaskComment(A, task.id, "hello", u);
    const l = await t.addAgencyTaskLink(A, task.id, "https://example.com/a", null);
    const nf = b.AgencyTaskNotFound;
    await expect(t.updateAgencyTask(B, task.id, { title: "hacked" }, u)).rejects.toBeInstanceOf(nf);
    await expect(t.moveAgencyTask(B, task.id, bTodo.id, 0, u)).rejects.toBeInstanceOf(nf);
    await expect(t.moveAgencyTask(B, task.id, aDone.id, 0, u)).rejects.toBeInstanceOf(nf);
    await expect(t.deleteAgencyTask(B, task.id, u)).rejects.toBeInstanceOf(nf);
    await expect(t.addAgencyTaskComment(B, task.id, "x", u)).rejects.toBeInstanceOf(nf);
    await expect(t.addAgencyTaskLink(B, task.id, "https://example.com", null)).rejects.toBeInstanceOf(nf);
    await expect(t.deleteAgencyTaskComment(B, c.id, u)).rejects.toBeInstanceOf(nf);
    await expect(t.removeAgencyTaskLink(B, l.id)).rejects.toBeInstanceOf(nf);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ title: `${P}secret`, columnId: aTodo.id });
    expect(await prisma.comment.count({ where: { taskId: task.id } })).toBe(1);
    expect(await prisma.taskLink.count({ where: { taskId: task.id } })).toBe(1);
  });

  it("links accept http(s) only; delete removes hidden row, comments and links", async () => {
    const board = await track(A, aClient);
    const [todo] = await cols(board.subprojectId);
    const task = await t.createAgencyTask(A, aClient, todo.id, { title: `${P}del` }, u);
    await expect(t.addAgencyTaskLink(A, task.id, "javascript:alert(1)", null)).rejects.toThrow();
    await expect(t.addAgencyTaskLink(A, task.id, "https://e.com/" + "a".repeat(2000), null)).rejects.toThrow();
    const l = await t.addAgencyTaskLink(A, task.id, "https://example.com/x", " Doc ");
    expect(await prisma.taskLink.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ title: "Doc" });
    await t.removeAgencyTaskLink(A, l.id);
    expect(await prisma.taskLink.count({ where: { taskId: task.id } })).toBe(0);
    await t.addAgencyTaskComment(A, task.id, "c", u);
    await expect(t.addAgencyTaskComment(A, task.id, "  ", u)).rejects.toThrow();
    await prisma.clientWorkHidden.create({ data: { clientAccountId: aClient, kind: "TASK", refId: task.id, hiddenById: u } });
    await t.deleteAgencyTask(A, task.id, u);
    expect(await prisma.task.count({ where: { id: task.id } })).toBe(0);
    expect(await prisma.clientWorkHidden.count({ where: { kind: "TASK", refId: task.id } })).toBe(0);
    expect(await prisma.comment.count({ where: { taskId: task.id } })).toBe(0);
  });

  it("a user can delete only their own comment", async () => {
    const board = await track(A, aClient);
    const [todo] = await cols(board.subprojectId);
    const task = await t.createAgencyTask(A, aClient, todo.id, { title: `${P}cm` }, u);
    const c = await t.addAgencyTaskComment(A, task.id, "mine", u);
    const stranger = await prisma.user.create({ data: { email: `${P}stranger@example.test`, name: `${P}stranger`, password: "x", role: "AGENCY", agencyId: A, agencyRole: "STAFF" } });
    try {
      await expect(t.deleteAgencyTaskComment(A, c.id, stranger.id)).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
      expect(await prisma.comment.count({ where: { id: c.id } })).toBe(1);
      await t.deleteAgencyTaskComment(A, c.id, u);
      expect(await prisma.comment.count({ where: { id: c.id } })).toBe(0);
    } finally {
      await prisma.user.delete({ where: { id: stranger.id } });
    }
  });

  it("listAgencyTasks filters by client, assignee and due", async () => {
    const aBoard = await track(A, aClient);
    const oBoard = await track(A, other);
    const bBoard = await track(B, bClient);
    const [aTodo, , aDone] = await cols(aBoard.subprojectId);
    const [oTodo] = await cols(oBoard.subprojectId);
    const [bTodo] = await cols(bBoard.subprojectId);
    const mk = async (col: string, client: string, name: string, due: string | null, agency = A) => {
      const r = await t.createAgencyTask(agency, client, col, { title: `${P}l-${name}` }, u);
      if (due) await t.updateAgencyTask(agency, r.id, { dueDate: new Date(`${due}T00:00:00Z`) }, u);
      return r.id;
    };
    const late = await mk(aTodo.id, aClient, "late", "2026-12-09");
    await mk(aTodo.id, aClient, "today", "2026-12-10");
    await mk(aTodo.id, aClient, "week", "2026-12-17");
    await mk(aTodo.id, aClient, "far", "2026-12-18");
    await mk(oTodo.id, other, "nodue", null);
    const doneT = await mk(aTodo.id, aClient, "done", "2026-12-01");
    await t.moveAgencyTask(A, doneT, aDone.id, 0, u);
    const foreign = await mk(bTodo.id, bClient, "foreign", "2026-12-09", B);
    const mine = (rows: { title: string }[]) => rows.map((r) => r.title).filter((x) => x.startsWith(`${P}l-`)).sort();
    const name = (n: string) => `${P}l-${n}`;

    const all = await t.listAgencyTasks(A, {}, NOW);
    expect(mine(all)).toEqual([name("far"), name("late"), name("nodue"), name("today"), name("week")]);
    expect(all.find((r) => r.id === late)).toMatchObject({ clientAccountId: aClient, columnName: "To Do", isDone: false, onReport: true, boardOnReport: true });
    expect(all.some((r) => r.id === foreign)).toBe(false);
    expect(mine(await t.listAgencyTasks(A, { clientAccountId: other }, NOW))).toEqual([name("nodue")]);
    expect(mine(await t.listAgencyTasks(A, { due: "overdue" }, NOW))).toEqual([name("late")]);
    expect(mine(await t.listAgencyTasks(A, { due: "week" }, NOW))).toEqual([name("today"), name("week")]);
    expect(mine(await t.listAgencyTasks(A, { due: "none" }, NOW))).toEqual([name("nodue")]);
    const withDone = await t.listAgencyTasks(A, { includeDone: true }, NOW);
    expect(withDone.find((r) => r.id === doneT)).toMatchObject({ isDone: true });
    // A B-side listing never sees A's tasks, and foreign client filter finds nothing.
    expect(mine(await t.listAgencyTasks(B, {}, NOW))).toEqual([name("foreign")]);
    expect(await t.listAgencyTasks(B, { clientAccountId: aClient }, NOW)).toEqual([]);
    // Assignee filter.
    const staff = await prisma.user.create({ data: { email: `${P}staff@example.test`, name: `${P}staff`, password: "x", role: "AGENCY", agencyId: A, agencyRole: "STAFF" } });
    try {
      await (await import("../people")).setAgencyTaskAssignees(A, late, [staff.id]);
      const mineAssigned = await t.listAgencyTasks(A, { assigneeId: staff.id }, NOW);
      expect(mineAssigned.map((r) => r.id)).toEqual([late]);
      expect(await t.listAgencyTasks(B, { assigneeId: staff.id }, NOW)).toEqual([]);
    } finally {
      await prisma.user.delete({ where: { id: staff.id } });
    }
  });
});
