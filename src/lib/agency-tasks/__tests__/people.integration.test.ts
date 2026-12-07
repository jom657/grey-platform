// Assignee rules against a real platform_* database with the canary agencies.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const P = "CANARY_PEOPLE_TEST_";
jest.setTimeout(120000);

run("agency task people against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, pe: typeof import("../people"), t: typeof import("../tasks"), b: typeof import("../board");
  let A: string, B: string, client: string, team: string, taskId: string, aStaff: string, aStaff2: string, aOff: string, bStaff: string;

  const mkUser = (key: string, extra: object) =>
    prisma.user.create({ data: { email: `${P}${key}@example.test`, name: `${P}${key}`, password: "x", ...extra } }).then((x: { id: string }) => x.id);

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    pe = await import("../people");
    t = await import("../tasks");
    b = await import("../board");
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    team = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    aStaff = await mkUser("a1", { role: "AGENCY", agencyId: A, agencyRole: "STAFF" });
    aStaff2 = await mkUser("a2", { role: "AGENCY", agencyId: A, agencyRole: "STAFF" });
    aOff = await mkUser("aoff", { role: "AGENCY", agencyId: A, agencyRole: "STAFF", isActive: false });
    bStaff = await mkUser("b1", { role: "AGENCY", agencyId: B, agencyRole: "STAFF" });
    client = (await prisma.clientAccount.create({ data: { businessName: `${P}client`, agencyId: A } })).id;
    const made = await t.createAgencyTask(A, client, "virtual:0", { title: `${P}task` }, team);
    taskId = made.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.activityLog.deleteMany({ where: { OR: [...(taskId ? [{ taskId }] : []), { metadata: { contains: P } }] } });
    await prisma.task.deleteMany({ where: { title: { startsWith: P } } });
    if (client) await prisma.project.deleteMany({ where: { clientAccountId: client } });
    await prisma.user.deleteMany({ where: { email: { startsWith: P } } });
    await prisma.clientAccount.deleteMany({ where: { businessName: `${P}client` } });
    await prisma.$disconnect();
  });

  it("listAssignableStaff has only active staff of this agency", async () => {
    const staff = await pe.listAssignableStaff(A);
    const ids = staff.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([aStaff, aStaff2]));
    expect(ids).not.toContain(aOff);
    expect(ids).not.toContain(bStaff);
    expect(ids).not.toContain(team);
    expect(Object.keys(staff[0]).sort()).toEqual(["id", "image", "name"]);
  });

  it("rejects other agency's staff, team users and deactivated users; foreign tasks", async () => {
    for (const bad of [bStaff, team, aOff]) await expect(pe.setAgencyTaskAssignees(A, taskId, [bad])).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    await expect(pe.setAgencyTaskAssignees(B, taskId, [bStaff])).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { assignees: true } })).toEqual({ assignees: [] });
  });

  it("keeps team assignees and deactivated agency users who were already on the task", async () => {
    await prisma.task.update({ where: { id: taskId }, data: { assignees: { connect: [{ id: team }, { id: aOff }] } } });
    await pe.setAgencyTaskAssignees(A, taskId, [aStaff]);
    let people = (await pe.peopleForTasks(A, [taskId]))[taskId];
    expect(people.find((p) => p.id === team)).toMatchObject({ fromAgency: false });
    expect(people.find((p) => p.id === aStaff)).toMatchObject({ fromAgency: true });
    expect(people.some((p) => p.id === aOff)).toBe(false); // an agency user the request dropped
    await pe.setAgencyTaskAssignees(A, taskId, [aStaff, aStaff2]);
    people = (await pe.peopleForTasks(A, [taskId]))[taskId];
    expect(people.map((p) => p.id).sort()).toEqual([team, aStaff, aStaff2].sort());
    await pe.setAgencyTaskAssignees(A, taskId, []);
    people = (await pe.peopleForTasks(A, [taskId]))[taskId];
    expect(people.map((p) => p.id)).toEqual([team]);
    expect(await pe.peopleForTasks(B, [taskId])).toEqual({});
  });

  it("a deactivated agency user already assigned stays visible and survives a resend; a new one is refused", async () => {
    await pe.setAgencyTaskAssignees(A, taskId, []);
    await prisma.task.update({ where: { id: taskId }, data: { assignees: { connect: [{ id: aOff }] } } });
    let people = (await pe.peopleForTasks(A, [taskId]))[taskId];
    expect(people.find((p) => p.id === aOff)).toMatchObject({ fromAgency: true });
    await pe.setAgencyTaskAssignees(A, taskId, [aOff, aStaff]); // the UI resends the current list
    people = (await pe.peopleForTasks(A, [taskId]))[taskId];
    expect(people.map((p) => p.id).sort()).toEqual([team, aOff, aStaff].sort());
    await pe.setAgencyTaskAssignees(A, taskId, []);
    await expect(pe.setAgencyTaskAssignees(A, taskId, [aOff])).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
    // B staff and team users not already on the task stay refused even in a mixed list.
    await expect(pe.setAgencyTaskAssignees(A, taskId, [aStaff, bStaff])).rejects.toBeInstanceOf(b.AgencyTaskNotFound);
  });

  it("commentAuthors resolves own comments only", async () => {
    const c = await t.addAgencyTaskComment(A, taskId, "hi", aStaff);
    expect(await pe.commentAuthors(A, [c.id])).toEqual({ [c.id]: { id: aStaff, name: `${P}a1`, image: null } });
    expect(await pe.commentAuthors(B, [c.id])).toEqual({});
  });
});
