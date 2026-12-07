// Agency-board tasks in "What we did" and "Coming up" against a real platform_* database with the
// canary agencies. Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_T6_TEST_";
const SP = "CANARY_SP_TEST_rep-";
jest.setTimeout(120000);

run("tasks on the client report against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, wd: typeof import("../work-done"), t: typeof import("@/lib/agency-tasks/tasks"), pr: typeof import("@/lib/agency-tasks/project");
  let cu: typeof import("../coming-up-tasks");
  let A: string, B: string, aClient: string, bClient: string, u: string;
  let bFeatures: string[] | null = null;
  const NOW = new Date("2026-12-10T12:00:00Z");

  async function cleanup() {
    const tasks = await prisma.task.findMany({ where: { OR: [{ title: { contains: P } }, { title: { contains: SP } }] }, select: { id: true } });
    const ids = tasks.map((x: { id: string }) => x.id);
    await prisma.clientWorkHidden.deleteMany({ where: { kind: "TASK", refId: { in: ids } } });
    await prisma.activityLog.deleteMany({ where: { OR: [{ taskId: { in: ids } }, { metadata: { contains: P } }] } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } });
    // Everything ensureClientProject made for any client with this test's prefix, children first (leftovers from failed runs too).
    const clients = await prisma.clientAccount.findMany({ where: { businessName: { startsWith: P } }, select: { id: true } });
    const cids = clients.map((c: { id: string }) => c.id);
    const projects = await prisma.project.findMany({ where: { clientAccountId: { in: cids } }, select: { id: true } });
    const pids = projects.map((x: { id: string }) => x.id);
    await prisma.activityLog.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.column.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.subproject.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.project.deleteMany({ where: { id: { in: pids } } });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    wd = await import("../work-done");
    t = await import("@/lib/agency-tasks/tasks");
    pr = await import("@/lib/agency-tasks/project");
    cu = await import("../coming-up-tasks");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    u = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    bFeatures = (await prisma.agency.findUniqueOrThrow({ where: { id: B } })).features;
    aClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-a`, agencyId: A } })).id;
    bClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-b`, agencyId: B } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      if (bFeatures) await prisma.agency.update({ where: { id: B }, data: { features: bFeatures } });
      await cleanup();
      await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  // The client's "Agency tasks" sub-project (made by the first createAgencyTask on virtual:0).
  const agencyTasks = async (agency: string, client: string) => {
    const e = await pr.ensureClientProject(agency, client, u);
    return { projectId: e.projectId, subprojectId: e.firstSubprojectId };
  };
  const doneCol = async (agency: string, client: string) => {
    const board = await agencyTasks(agency, client);
    return prisma.column.findFirstOrThrow({ where: { subprojectId: board.subprojectId, isDone: true } });
  };
  const todoCol = async (agency: string, client: string) => {
    const board = await agencyTasks(agency, client);
    return prisma.column.findFirstOrThrow({ where: { subprojectId: board.subprojectId, name: "To do" } });
  };
  async function finished(agency: string, client: string, title: string, at: string) {
    const { id } = await t.createAgencyTask(agency, client, "virtual:0", { title }, u);
    await t.moveAgencyTask(agency, id, (await doneCol(agency, client)).id, 0, u);
    await prisma.task.update({ where: { id }, data: { completedAt: new Date(at) } });
    return id;
  }
  const taskItems = async (agency: string, client: string, includeHidden = false) =>
    (await wd.readWorkDone(agency, client, "2026-12", { now: NOW, includeHidden })).items.filter((i) => i.kind === "TASK" && i.text.includes(P));

  it("a completed agency-board task shows in its month", async () => {
    const id = await finished(B, bClient, `${P}done`, "2026-12-05T10:00:00Z");
    const items = await taskItems(B, bClient);
    expect(items).toEqual([{ day: "2026-12-05", kind: "TASK", text: `${P}done`, url: null, ref: { kind: "TASK", refId: id } }]);
    const nov = (await wd.readWorkDone(B, bClient, "2026-11", { now: NOW })).items.filter((i) => i.text.includes(P));
    expect(nov).toEqual([]);
  });

  it("a hidden task doesn't, unless includeHidden (then hidden: true)", async () => {
    const id = await finished(B, bClient, `${P}hidden`, "2026-12-06T10:00:00Z");
    await prisma.clientWorkHidden.create({ data: { clientAccountId: bClient, kind: "TASK", refId: id, hiddenById: u } });
    expect((await taskItems(B, bClient)).map((i) => i.text)).not.toContain(`${P}hidden`);
    const all = await taskItems(B, bClient, true);
    expect(all.find((i) => i.text === `${P}hidden`)).toMatchObject({ hidden: true });
  });

  // A done task in a second sub-project of the client's project; `on` sets its report switch.
  async function otherSubTask(agency: string, client: string, title: string, on: boolean) {
    const board = await agencyTasks(agency, client);
    const sub = await prisma.subproject.create({ data: { name: `${SP}sub`, projectId: board.projectId, position: 5, showOnReport: on } });
    const col = await prisma.column.create({ data: { name: "Done", isDone: true, position: 0, projectId: board.projectId, subprojectId: sub.id } });
    const task = await prisma.task.create({ data: { title, position: 0, columnId: col.id, projectId: board.projectId, subprojectId: sub.id, creatorId: u, completedAt: new Date("2026-12-07T10:00:00Z"), dueDate: new Date("2026-12-14T00:00:00Z") } });
    await prisma.task.update({ where: { id: task.id }, data: { completedAt: null } }); // open copy for coming up
    return { sub: sub.id, task: task.id };
  }
  const inCu = async (agency: string, client: string, id: string) => (await cu.readComingUpTasks(agency, client, NOW)).some((r) => r.id === id);

  it("a done task in a sub-project with the switch on shows; one in an off sub-project doesn't", async () => {
    const on = await otherSubTask(B, bClient, `${SP}on`, true);
    const off = await otherSubTask(B, bClient, `${SP}off`, false);
    for (const x of [on, off]) await prisma.task.update({ where: { id: x.task }, data: { completedAt: new Date("2026-12-07T10:00:00Z") } });
    const texts = (await taskItems(B, bClient)).map((i) => i.text);
    const all = (await wd.readWorkDone(B, bClient, "2026-12", { now: NOW })).items.map((i) => i.text);
    expect(all).toContain(`${SP}on`);
    expect(all).not.toContain(`${SP}off`);
    expect(texts).not.toContain(`${SP}off`);
  });

  it("turning the sub-project off removes its tasks from work done and coming up; a hidden one stays hidden after turning it back on", async () => {
    const x = await otherSubTask(B, bClient, `${SP}toggle-open`, true); // open, due soon
    const done = await prisma.task.create({ data: { title: `${SP}toggle-done`, position: 1, columnId: (await prisma.column.findFirstOrThrow({ where: { subprojectId: x.sub } })).id, projectId: (await prisma.task.findUniqueOrThrow({ where: { id: x.task } })).projectId, subprojectId: x.sub, creatorId: u, completedAt: new Date("2026-12-07T10:00:00Z") } });
    const work = async () => (await wd.readWorkDone(B, bClient, "2026-12", { now: NOW })).items.some((i) => i.ref?.refId === done.id);
    // 1. switch on, nothing hidden: both readers list the tasks
    expect(await work()).toBe(true);
    expect(await inCu(B, bClient, x.task)).toBe(true);
    // 2. switch off: both drop them (no hidden rows involved)
    await prisma.subproject.update({ where: { id: x.sub }, data: { showOnReport: false } });
    expect(await work()).toBe(false);
    expect(await inCu(B, bClient, x.task)).toBe(false);
    // 3. hide each one by one, switch back on: still hidden
    for (const id of [done.id, x.task]) await prisma.clientWorkHidden.create({ data: { clientAccountId: bClient, kind: "TASK", refId: id, hiddenById: u } });
    await prisma.subproject.update({ where: { id: x.sub }, data: { showOnReport: true } });
    expect(await work()).toBe(false);
    expect(await inCu(B, bClient, x.task)).toBe(false);
  });

  it("tasks of a house project with no client never appear", async () => {
    const proj = await prisma.project.create({ data: { name: `${SP}house`, owner: { connect: { id: u } }, kind: "INTERNAL", agency: { connect: { id: B } } } });
    const sub = await prisma.subproject.create({ data: { name: `${SP}house-sub`, projectId: proj.id, position: 0, showOnReport: true } });
    const col = await prisma.column.create({ data: { name: "Done", isDone: true, position: 0, projectId: proj.id, subprojectId: sub.id } });
    const task = await prisma.task.create({ data: { title: `${SP}house-task`, position: 0, columnId: col.id, projectId: proj.id, subprojectId: sub.id, creatorId: u, completedAt: new Date("2026-12-07T10:00:00Z"), dueDate: new Date("2026-12-14T00:00:00Z") } });
    try {
      expect((await wd.readWorkDone(B, bClient, "2026-12", { now: NOW })).items.map((i) => i.text)).not.toContain(`${SP}house-task`);
      expect(await inCu(B, bClient, task.id)).toBe(false);
    } finally {
      await prisma.task.deleteMany({ where: { projectId: proj.id } });
      await prisma.column.deleteMany({ where: { projectId: proj.id } });
      await prisma.subproject.deleteMany({ where: { projectId: proj.id } });
      await prisma.project.delete({ where: { id: proj.id } });
    }
  });

  it("moving it back out of Done removes it", async () => {
    const id = await finished(B, bClient, `${P}undone`, "2026-12-08T10:00:00Z");
    expect((await taskItems(B, bClient)).map((i) => i.text)).toContain(`${P}undone`);
    await t.moveAgencyTask(B, id, (await todoCol(B, bClient)).id, 0, u);
    expect((await taskItems(B, bClient)).map((i) => i.text)).not.toContain(`${P}undone`);
  });

  it("feature off → no TASK items and no coming up", async () => {
    const id = await finished(B, bClient, `${P}feat`, "2026-12-09T10:00:00Z");
    await prisma.task.update({ where: { id }, data: { dueDate: new Date("2026-12-20T00:00:00Z") } });
    await prisma.agency.update({ where: { id: B }, data: { features: bFeatures!.filter((f) => f !== "tool:tasks") } });
    try {
      expect(await taskItems(B, bClient)).toEqual([]);
      expect(await cu.readComingUpTasks(B, bClient, NOW)).toEqual([]);
    } finally {
      await prisma.agency.update({ where: { id: B }, data: { features: bFeatures! } });
    }
  });

  it("coming up lists open tasks due in the next 30 days, not hidden ones", async () => {
    const mk = async (title: string, due: string | null, hide = false) => {
      const { id } = await t.createAgencyTask(B, bClient, "virtual:0", { title: `${P}${title}` }, u);
      if (due) await prisma.task.update({ where: { id }, data: { dueDate: new Date(`${due}T00:00:00Z`) } });
      if (hide) await prisma.clientWorkHidden.create({ data: { clientAccountId: bClient, kind: "TASK", refId: id, hiddenById: u } });
      return id;
    };
    const a = await mk("cu-a", "2026-12-12");
    await mk("cu-hidden", "2026-12-13", true);
    await mk("cu-over", "2026-12-09");
    await mk("cu-nodue", null);
    const rows = (await cu.readComingUpTasks(B, bClient, NOW)).filter((r) => r.title.includes(P));
    expect(rows.find((r) => r.title === `${P}cu-a`)).toEqual({ id: a, title: `${P}cu-a`, dueDate: "2026-12-12" });
    expect(rows.map((r) => r.title)).not.toEqual(expect.arrayContaining([`${P}cu-hidden`]));
    expect(rows.map((r) => r.title)).not.toContain(`${P}cu-over`);
    expect(rows.map((r) => r.title)).not.toContain(`${P}cu-nodue`);
    expect((await prisma.agency.findUniqueOrThrow({ where: { id: A } })).features).toContain("tool:tasks"); // so [] below is scoping, not the feature switch
    expect(await cu.readComingUpTasks(A, bClient, NOW)).toEqual([]); // another agency's client
  });

  it("the live report sanitizes the house name in task titles for a non-house agency", async () => {
    const { getLiveClientReport } = await import("../live-report");
    const id = await finished(B, bClient, `Magnet Marketing blog refresh ${P}san`, new Date().toISOString());
    const { id: open } = await t.createAgencyTask(B, bClient, "virtual:0", { title: `Magnet Marketing audit ${P}san2` }, u);
    const soon = new Date(Date.now() + 3 * 86_400_000);
    await prisma.task.update({ where: { id: open }, data: { dueDate: soon } });
    const r = await getLiveClientReport(B, bClient);
    const done = r.workDone.items.find((i) => i.ref?.refId === id);
    expect(done).toBeDefined();
    expect(done!.text).not.toMatch(/Magnet/);
    const up = r.comingUpTasks.find((x) => x.id === open);
    expect(up).toBeDefined();
    expect(up!.title).not.toMatch(/Magnet/);
  });
});
