// Team pages with an agency-owned project, against a real platform_* database.
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const PREFIX = "CANARY_T5_TEST_";
jest.setTimeout(60000);

let adminId = "";
jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => ({ user: { id: adminId, role: "ADMIN" } })),
}));
jest.mock("@/lib/agencies/scope", () => {
  const actual = jest.requireActual("@/lib/agencies/scope");
  return { ...actual, getAgencyScope: jest.fn(async () => null) };
});

run("team access to an agency-owned project", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any;
  let agencyUserId = "", clientId = "", projectId = "";

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    const A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    adminId = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    agencyUserId = (await prisma.user.create({
      data: { email: `${PREFIX}staff@example.test`, name: `${PREFIX}staff`, role: "AGENCY", agencyId: A, agencyRole: "STAFF" },
    })).id;
    clientId = (await prisma.clientAccount.create({ data: { businessName: `${PREFIX}client`, agencyId: A } })).id;
    const { ensureClientProject } = await import("../project");
    projectId = (await ensureClientProject(A, clientId, agencyUserId)).projectId;
  });

  afterAll(async () => {
    if (!prisma) return;
    if (clientId) await prisma.subproject.deleteMany({ where: { project: { clientAccountId: clientId } } });
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (clientId) await prisma.clientAccount.deleteMany({ where: { id: clientId } });
    if (agencyUserId) await prisma.user.deleteMany({ where: { id: agencyUserId } });
    await prisma.$disconnect();
  });

  it("shows the project in the team list with the agency user as owner", async () => {
    const { loadProjectsPage } = await import("@/actions/projects-list");
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(project.ownerId).toBe(agencyUserId);
    const page = await loadProjectsPage({ q: project.name });
    expect(page.items.some((p: { id: string }) => p.id === projectId)).toBe(true);
  });

  it("getProjectForSettings works for an admin", async () => {
    const { getProjectForSettings } = await import("@/actions/projects");
    const p = await getProjectForSettings(projectId);
    expect(p).toMatchObject({ id: projectId, ownerId: agencyUserId });
  });
});
