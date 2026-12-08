/**
 * @jest-environment node
 */
// The portal project actions against a real platform_* database, through the real tenantDb (the
// structure helpers' interactive $transaction included) with Canary A and Canary B. Only the
// portal session is mocked. Runs only when TENANT_TEST_DATABASE_URL is set; run with --runInBand.
// Rows use the CANARY_SP_TEST_act- prefix and are removed in afterAll.
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_SP_TEST_act-";
jest.setTimeout(180000);

run("portal project actions against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, a: typeof import("../portal-projects");
  let A: string, B: string, aClient: string, bClient: string, u: string;
  let projectId: string, firstSub: string, newSub: string;

  const as = (agencyId: string) => portalAuth.mockResolvedValue({ userId: u, agencyId, agencyRole: "OWNER", viewer: "agency", canWrite: true });
  const cols = async (sub: string) =>
    (await prisma.column.findMany({ where: { subprojectId: sub }, orderBy: { position: "asc" } })) as { id: string; name: string; isDone: boolean; color: string; position: number }[];

  async function cleanup() {
    const clients = await prisma.clientAccount.findMany({ where: { businessName: { startsWith: P } }, select: { id: true } });
    const projects = await prisma.project.findMany({ where: { clientAccountId: { in: clients.map((c: { id: string }) => c.id) } }, select: { id: true } });
    const pids = projects.map((x: { id: string }) => x.id);
    await prisma.activityLog.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.column.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.subproject.deleteMany({ where: { projectId: { in: pids } } });
    await prisma.project.deleteMany({ where: { id: { in: pids } } });
    await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    a = await import("../portal-projects");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    u = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    await cleanup(); // leftovers from a failed run
    aClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-a`, agencyId: A } })).id;
    bClient = (await prisma.clientAccount.create({ data: { businessName: `${P}client-b`, agencyId: B } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      await cleanup();
    } finally {
      await prisma.$disconnect();
    }
  });

  it("both canary agencies have tasks turned on", async () => {
    as(A);
    expect(await a.listPortalProjects()).toMatchObject({ ok: true });
    as(B);
    expect(await a.listPortalProjects()).toMatchObject({ ok: true });
  });

  it("createPortalSubproject on a client with no project makes Agency tasks first, then the new one, both on the report", async () => {
    as(A);
    const r = await a.createPortalSubproject(aClient, "Local SEO");
    if (!r.ok) throw new Error(r.error);
    newSub = r.id;
    const project = await prisma.project.findFirstOrThrow({ where: { clientAccountId: aClient } });
    projectId = project.id;
    expect(project.agencyId).toBe(A);
    const subs = await prisma.subproject.findMany({ where: { projectId }, orderBy: { position: "asc" } });
    expect(subs.map((s: { name: string; showOnReport: boolean }) => [s.name, s.showOnReport])).toEqual([
      ["Agency tasks", true],
      ["Local SEO", true],
    ]);
    firstSub = subs[0].id;
    expect(subs[1].id).toBe(newSub);
    expect((await cols(newSub)).map((c) => [c.name, c.isDone])).toEqual([
      ["To Do", false],
      ["In Progress", false],
      ["Done", true],
    ]);
    const list = await a.listPortalProjects();
    if (!list.ok) throw new Error(list.error);
    expect(list.clients.find((c) => c.id === aClient)).toEqual({ id: aClient, name: `${P}client-a`, hasProject: true, subprojectCount: 2 });
  });

  it("rename, report switch, reorder and read round trip", async () => {
    as(A);
    expect(await a.renamePortalSubproject(newSub, "  Maps  ")).toEqual({ ok: true });
    expect(await a.setPortalSubprojectOnReport(newSub, false)).toEqual({ ok: true });
    expect(await a.reorderPortalSubprojects(aClient, [newSub, firstSub])).toEqual({ ok: true });
    expect(await a.reorderPortalSubprojects(aClient, [newSub])).toEqual({ ok: false, error: "The list has changed. Refresh and try again" });
    const r = await a.getPortalProject(aClient, newSub);
    if (!r.ok) throw new Error(r.error);
    expect(r.selected).toBe(newSub);
    expect(r.project.subprojects.map((s) => [s.id, s.name, s.showOnReport])).toEqual([
      [newSub, "Maps", false],
      [firstSub, "Agency tasks", true],
    ]);
    expect(r.board.columns.map((c) => c.name)).toEqual(["To Do", "In Progress", "Done"]);
    const o = await a.getPortalProjectOverview(aClient);
    if (!o.ok) throw new Error(o.error);
    expect(o.summaries.map((x) => x.id)).toEqual([newSub, firstSub]);
    expect(o.summaries[0].columns.map((c) => c.name)).toEqual(["To Do", "In Progress", "Done"]);
  });

  it("column create, edit, Done switch, reorder and delete round trip", async () => {
    as(A);
    const made = await a.createPortalColumn(newSub, "Review");
    if (!made.ok) throw new Error(made.error);
    expect((await cols(newSub)).map((c) => [c.name, c.position])).toEqual([
      ["To Do", 0],
      ["In Progress", 1],
      ["Review", 2],
      ["Done", 3],
    ]);
    expect(await a.updatePortalColumn(made.id, { name: "QA", color: "#22c55e" })).toEqual({ ok: true });
    expect((await cols(newSub)).find((c) => c.id === made.id)).toMatchObject({ name: "QA", color: "#22c55e" });
    expect(await a.updatePortalColumn(made.id, { color: "not-a-colour" })).toEqual({ ok: false, error: "That color isn't valid" });

    const done = (await cols(newSub)).find((c) => c.name === "Done")!;
    expect(await a.setPortalColumnDone(done.id, false)).toEqual({ ok: false, error: "Keep at least one Done column" });
    expect(await a.deletePortalColumn(done.id)).toEqual({ ok: false, error: "Keep at least one Done column" });
    expect(await a.setPortalColumnDone(made.id, true)).toEqual({ ok: true });
    expect(await a.setPortalColumnDone(done.id, false)).toEqual({ ok: true });
    expect(await a.setPortalColumnDone(done.id, true)).toEqual({ ok: true });

    const order = (await cols(newSub)).map((c) => c.id).reverse();
    expect(await a.reorderPortalColumns(newSub, order)).toEqual({ ok: true });
    expect((await cols(newSub)).map((c) => c.id)).toEqual(order);

    expect(await a.deletePortalColumn(made.id)).toEqual({ ok: true });
    expect((await cols(newSub)).map((c) => c.name)).toEqual(["Done", "In Progress", "To Do"]);

    // A column with a task can't go.
    const todo = (await cols(newSub)).find((c) => c.name === "To Do")!;
    await prisma.task.create({ data: { title: `${P}task`, position: 0, columnId: todo.id, projectId, subprojectId: newSub, creatorId: u } });
    expect(await a.deletePortalColumn(todo.id)).toEqual({ ok: false, error: "Move or delete its tasks first" });
  });

  it("Canary B is refused on Canary A's ids, and nothing changes", async () => {
    const before = { subs: await prisma.subproject.findMany({ where: { projectId }, orderBy: { id: "asc" } }), cols: await cols(newSub) };
    const col = before.cols[0].id;
    as(B);
    const NF = { ok: false, error: "Not found" };
    expect(await a.getPortalProject(aClient)).toEqual(NF);
    expect(await a.getPortalProjectOverview(aClient)).toEqual(NF);
    expect(await a.createPortalSubproject(aClient, "Sneaky")).toEqual(NF);
    expect(await a.renamePortalSubproject(newSub, "Sneaky")).toEqual(NF);
    expect(await a.deletePortalSubproject(newSub)).toEqual(NF);
    expect(await a.reorderPortalSubprojects(aClient, [firstSub, newSub])).toEqual(NF);
    expect(await a.setPortalSubprojectOnReport(newSub, true)).toEqual(NF);
    expect(await a.createPortalColumn(newSub, "Sneaky")).toEqual(NF);
    expect(await a.updatePortalColumn(col, { name: "Sneaky" })).toEqual(NF);
    expect(await a.deletePortalColumn(col)).toEqual(NF);
    expect(await a.setPortalColumnDone(col, true)).toEqual(NF);
    expect(await a.reorderPortalColumns(newSub, before.cols.map((c) => c.id))).toEqual(NF);
    const list = await a.listPortalProjects();
    if (!list.ok) throw new Error(list.error);
    expect(list.clients.map((c) => c.id)).toContain(bClient);
    expect(list.clients.map((c) => c.id)).not.toContain(aClient);
    expect(await prisma.subproject.findMany({ where: { projectId }, orderBy: { id: "asc" } })).toEqual(before.subs);
    expect(await cols(newSub)).toEqual(before.cols);
  });

  it("deleting a system sub-project is refused", async () => {
    as(A);
    const sys = await prisma.subproject.create({ data: { name: `${P}requests`, projectId, position: 5, isClientRequests: true } });
    expect(await a.deletePortalSubproject(sys.id)).toEqual({ ok: false, error: "This group is used by client requests and can't be deleted" });
    expect(await prisma.subproject.count({ where: { id: sys.id } })).toBe(1);
    await prisma.subproject.delete({ where: { id: sys.id } });
  });

  it("deleting a sub-project removes its columns and tasks; its stale ids are Not found", async () => {
    as(A);
    const oldCols = await cols(newSub);
    expect(await a.deletePortalSubproject(newSub)).toEqual({ ok: true });
    expect(await prisma.subproject.count({ where: { id: newSub } })).toBe(0);
    expect(await prisma.column.count({ where: { subprojectId: newSub } })).toBe(0);
    expect(await prisma.task.count({ where: { subprojectId: newSub } })).toBe(0);
    const NF = { ok: false, error: "Not found" };
    expect(await a.renamePortalSubproject(newSub, "Back")).toEqual(NF);
    expect(await a.createPortalColumn(newSub, "Back")).toEqual(NF);
    expect(await a.updatePortalColumn(oldCols[0].id, { name: "Back" })).toEqual(NF);
    expect(await a.deletePortalColumn(oldCols[0].id)).toEqual(NF);
    // A stale sub-project id when reading falls back to the first one.
    const r = await a.getPortalProject(aClient, newSub);
    expect(r).toMatchObject({ ok: true, selected: firstSub });
  });
});
