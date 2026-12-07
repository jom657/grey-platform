// moveAgencyTask / deleteAgencyTask keep column positions contiguous with a constant number of queries.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_T12_TEST_";
jest.setTimeout(120000);

run("agency task moves against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, t: typeof import("../tasks"), pr: typeof import("../project");
  let A: string, client: string, u: string;

  async function cleanup() {
    const tasks = await prisma.task.findMany({ where: { title: { startsWith: P } }, select: { id: true } });
    const ids = tasks.map((x: { id: string }) => x.id);
    await prisma.activityLog.deleteMany({ where: { OR: [{ taskId: { in: ids } }, { metadata: { contains: P } }] } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } });
    if (client) await prisma.project.deleteMany({ where: { clientAccountId: client } });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    t = await import("../tasks");
    pr = await import("../project");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    u = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    client = (await prisma.clientAccount.create({ data: { businessName: `${P}client`, agencyId: A } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await cleanup();
    await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
    await prisma.$disconnect();
  });

  const order = async (colId: string) =>
    (await prisma.task.findMany({ where: { columnId: colId }, orderBy: { position: "asc" }, select: { title: true, position: true } })).map(
      (x: { title: string; position: number }) => `${x.position}:${x.title.replace(P, "")}`,
    );

  it("moves within a column and across columns, positions contiguous and ordered", async () => {
    const board = await pr.ensureClientProject(A, client, u);
    const [todo, doing] = await prisma.column.findMany({ where: { subprojectId: board.firstSubprojectId }, orderBy: { position: "asc" } });
    const ids: Record<string, string> = {};
    for (const n of ["a", "b", "c", "d", "e"]) ids[n] = (await t.createAgencyTask(A, client, todo.id, { title: `${P}${n}` }, u)).id;
    expect(await order(todo.id)).toEqual(["0:a", "1:b", "2:c", "3:d", "4:e"]);

    await t.moveAgencyTask(A, ids.a, todo.id, 2, u); // down
    expect(await order(todo.id)).toEqual(["0:b", "1:c", "2:a", "3:d", "4:e"]);
    await t.moveAgencyTask(A, ids.e, todo.id, 0, u); // up
    expect(await order(todo.id)).toEqual(["0:e", "1:b", "2:c", "3:a", "4:d"]);

    await t.moveAgencyTask(A, ids.c, doing.id, 0, u); // across, into an empty column
    expect(await order(todo.id)).toEqual(["0:e", "1:b", "2:a", "3:d"]);
    expect(await order(doing.id)).toEqual(["0:c"]);
    await t.moveAgencyTask(A, ids.b, doing.id, 0, u); // across, to the front
    expect(await order(todo.id)).toEqual(["0:e", "1:a", "2:d"]);
    expect(await order(doing.id)).toEqual(["0:b", "1:c"]);
    await t.moveAgencyTask(A, ids.e, doing.id, 99, u); // across, past the end clamps
    expect(await order(todo.id)).toEqual(["0:a", "1:d"]);
    expect(await order(doing.id)).toEqual(["0:b", "1:c", "2:e"]);

    await t.deleteAgencyTask(A, ids.b, u); // delete closes the gap
    expect(await order(doing.id)).toEqual(["0:c", "1:e"]);
  });
});
