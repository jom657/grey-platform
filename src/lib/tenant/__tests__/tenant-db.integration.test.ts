// Cross-agency leak tests against a real platform_* database seeded with
// `npm run db:seed:canary`. Runs only when TENANT_TEST_DATABASE_URL is set
// (npm run test:tenant); skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

run("tenantDb against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, tenantDb: any, TenantModelError: any;
  let A: string, B: string, aTask: { id: string; title: string }, bTask: { id: string };

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    ({ tenantDb } = await import("@/lib/tenant/db"));
    ({ TenantModelError } = await import("@/lib/tenant/model-paths"));
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    aTask = await prisma.task.findFirstOrThrow({ where: { title: { startsWith: "CANARY_A_" } }, select: { id: true, title: true } });
    bTask = await prisma.task.findFirstOrThrow({ where: { title: { startsWith: "CANARY_B_" } }, select: { id: true } });
  });

  afterAll(async () => {
    await prisma?.$disconnect?.();
  });

  it("B's task list holds only B's tasks", async () => {
    const titles: string[] = (await tenantDb(B).task.findMany({ select: { title: true } })).map((t: { title: string }) => t.title);
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.some((t) => t.startsWith("CANARY_A_"))).toBe(false);
    expect(titles.every((t) => t.startsWith("CANARY_B_"))).toBe(true);
  });

  it("B can't read A's task by id", async () => {
    await expect(tenantDb(B).task.findUnique({ where: { id: aTask.id } })).resolves.toBeNull();
    await expect(tenantDb(B).task.findFirst({ where: { id: aTask.id } })).resolves.toBeNull();
  });

  it("B can't update or delete A's task", async () => {
    await expect(tenantDb(B).task.update({ where: { id: aTask.id }, data: { title: "hacked" } })).rejects.toThrow();
    await expect(tenantDb(B).task.updateMany({ where: { id: aTask.id }, data: { title: "hacked" } })).resolves.toEqual({ count: 0 });
    await expect(tenantDb(B).task.deleteMany({ where: { id: aTask.id } })).resolves.toEqual({ count: 0 });
    const still = await prisma.task.findUnique({ where: { id: aTask.id }, select: { title: true } });
    expect(still.title).toBe(aTask.title);
  });

  it("B can't attach a comment to A's task, but can to its own", async () => {
    const authorId = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    await expect(tenantDb(B).comment.create({ data: { taskId: aTask.id, authorId, content: "x" } })).rejects.toBeInstanceOf(TenantModelError);
    await expect(
      tenantDb(B).comment.create({ data: { task: { connect: { id: aTask.id } }, author: { connect: { id: authorId } }, content: "x" } }),
    ).rejects.toBeInstanceOf(TenantModelError);
    const ok = await tenantDb(B).comment.create({ data: { taskId: bTask.id, authorId, content: "CANARY_B_ ok" } });
    await prisma.comment.delete({ where: { id: ok.id } });
  });

  it("B can't move its own task under A's project", async () => {
    const aProject = await prisma.project.findFirstOrThrow({ where: { clientAccount: { agencyId: A } }, select: { id: true } });
    await expect(tenantDb(B).task.update({ where: { id: bTask.id }, data: { projectId: aProject.id } })).rejects.toBeInstanceOf(TenantModelError);
  });

  it("B can't create a client for another agency", async () => {
    await expect(tenantDb(B).clientAccount.create({ data: { businessName: "x", agencyId: A } })).rejects.toBeInstanceOf(TenantModelError);
  });

  it("B's credential rows and clients hold no A marker", async () => {
    const creds = await tenantDb(B).overviewCredential.findMany({ select: { label: true } });
    expect(creds.length).toBeGreaterThan(0);
    expect(JSON.stringify(creds)).not.toContain("CANARY_A_");
    const clients = await tenantDb(B).clientAccount.findMany({ include: { project: { include: { tasks: true } } } });
    expect(JSON.stringify(clients)).not.toContain("CANARY_A_");
  });

  it("counts are scoped too", async () => {
    const all = await prisma.task.count({ where: { title: { startsWith: "CANARY_" } } });
    const mine = await tenantDb(B).task.count();
    expect(mine).toBeLessThan(all);
  });

  it("refuses raw SQL and platform-only models", async () => {
    const db = tenantDb(B);
    expect(() => db.$queryRaw`SELECT 1`).toThrow(TenantModelError);
    expect(() => db.$executeRawUnsafe("SELECT 1")).toThrow(TenantModelError);
    expect(() => db.$queryRawUnsafe("SELECT 1")).toThrow(TenantModelError);
    expect(() => db.$executeRaw`SELECT 1`).toThrow(TenantModelError);
    await expect(db.user.findMany()).rejects.toBeInstanceOf(TenantModelError);
    await expect(db.agencyConnection.findMany()).rejects.toBeInstanceOf(TenantModelError);
  });

  it("portal helpers: B sees only its own clients and can't open or edit A's", async () => {
    const { listPortalClients, getPortalClient } = await import("@/lib/portal/clients");
    const { getPortalOnboarding, savePortalOnboarding, PortalNotFoundError } = await import("@/lib/portal/onboarding");
    const aClient = await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: A }, select: { id: true } });
    const list = await listPortalClients(B);
    expect(list.length).toBeGreaterThan(0);
    expect(JSON.stringify(list)).not.toContain("CANARY_A_");
    await expect(getPortalClient(B, aClient.id)).resolves.toBeNull();
    await expect(getPortalOnboarding(B, aClient.id)).resolves.toBeNull();
    await expect(savePortalOnboarding(B, aClient.id, { business_name: "x" })).rejects.toBeInstanceOf(PortalNotFoundError);
    const { getPortalAutomations } = await import("@/lib/portal/automations");
    await expect(getPortalAutomations(B, aClient.id)).resolves.toBeNull();
    const bClient = await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: B }, select: { id: true } });
    await expect(getPortalAutomations(B, bClient.id)).resolves.toEqual(expect.any(Array));
    const { getPortalReport } = await import("@/lib/portal/reports");
    await expect(getPortalReport(B, aClient.id, "month")).resolves.toBeNull();
    const mine = await getPortalReport(B, bClient.id, "month");
    expect(JSON.stringify(mine)).not.toContain("CANARY_A_");
  }, 30_000); // many round trips to the remote database

  it("nested include/select can't reach other agencies or platform secrets", async () => {
    const db = tenantDb(B);
    await expect(db.automation.findMany({ include: { clients: { include: { clientAccount: true } } } })).rejects.toBeInstanceOf(TenantModelError);
    await expect(db.clientAccount.findMany({ include: { agency: { include: { connections: true, users: true } } } })).rejects.toBeInstanceOf(TenantModelError);
    await expect(db.task.findMany({ include: { creator: { include: { tasks: true } } } })).rejects.toBeInstanceOf(TenantModelError);
  });

  it("reads shared catalog models but can't write them", async () => {
    const db = tenantDb(B);
    await expect(db.question.findMany({ take: 1 })).resolves.toEqual(expect.any(Array));
    await expect(db.formSection.create({ data: { key: "x", title: "x" } })).rejects.toBeInstanceOf(TenantModelError);
  });
});
