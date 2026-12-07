// moveAgencyTask on columns with gaps in their positions (the team board's deletes leave gaps, and
// every team column is shared with the portal): the task lands at the requested index and the
// affected columns are renumbered 0..n-1. Runs only when TENANT_TEST_DATABASE_URL is set.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_SP_TEST_mv-";
jest.setTimeout(120000);

run("agency task moves over position gaps", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, t: typeof import("../tasks"), pr: typeof import("../project");
  let A: string, client: string, u: string;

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
    const tasks = await prisma.task.findMany({ where: { title: { startsWith: P } }, select: { id: true } });
    const ids = tasks.map((x: { id: string }) => x.id);
    await prisma.activityLog.deleteMany({ where: { OR: [{ taskId: { in: ids } }, { metadata: { contains: P } }] } });
    await prisma.task.deleteMany({ where: { id: { in: ids } } });
    if (client) await prisma.project.deleteMany({ where: { clientAccountId: client } });
    await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: P } } });
    await prisma.$disconnect();
  });

  const order = async (colId: string) =>
    (await prisma.task.findMany({ where: { columnId: colId }, orderBy: { position: "asc" }, select: { title: true, position: true } })).map(
      (x: { title: string; position: number }) => `${x.position}:${x.title.replace(P, "")}`,
    );
  /** Creates tasks in a column, then sets their positions directly (gaps a team delete would leave). */
  async function seed(colId: string, rows: [string, number][]) {
    const ids: Record<string, string> = {};
    for (const [n] of rows) ids[n] = (await t.createAgencyTask(A, client, colId, { title: `${P}${n}` }, u)).id;
    for (const [n, pos] of rows) await prisma.task.update({ where: { id: ids[n] }, data: { position: pos } });
    return ids;
  }

  it("dropping at the end of a gapped column lands last, and both columns are renumbered", async () => {
    const board = await pr.ensureClientProject(A, client, u);
    const [todo, doing] = await prisma.column.findMany({ where: { subprojectId: board.firstSubprojectId }, orderBy: { position: "asc" } });
    const target = await seed(todo.id, [["x", 0], ["y", 5], ["z", 9]]);
    const src = await seed(doing.id, [["m", 0], ["n", 4]]);
    expect(await order(todo.id)).toEqual(["0:x", "5:y", "9:z"]);
    await t.moveAgencyTask(A, src.m, todo.id, 3, u);
    expect(await order(todo.id)).toEqual(["0:x", "1:y", "2:z", "3:m"]);
    expect(await order(doing.id)).toEqual(["0:n"]);
    // clean these out of the shared columns for the next case
    await prisma.task.deleteMany({ where: { id: { in: [...Object.values(target), ...Object.values(src)] } } });
  });

  it("moving the first task to the end of a gapped column (A0,B2,C5) gives B,C,A", async () => {
    const board = await pr.ensureClientProject(A, client, u);
    const [todo] = await prisma.column.findMany({ where: { subprojectId: board.firstSubprojectId }, orderBy: { position: "asc" } });
    const ids = await seed(todo.id, [["A", 0], ["B", 2], ["C", 5]]);
    await t.moveAgencyTask(A, ids.A, todo.id, 2, u);
    expect(await order(todo.id)).toEqual(["0:B", "1:C", "2:A"]);
  });
});
