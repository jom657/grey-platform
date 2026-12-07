/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    clientAccount: { findMany: jest.fn(async () => []) },
    user: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    project: {
      findUnique: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
      create: jest.fn(async () => ({ id: "p1" })),
      update: jest.fn(),
    },
    // The client link and the portal release run in one transaction (E2 review).
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(jest.requireMock("@/lib/prisma").default)),
  },
}));
jest.mock("@/lib/vault/queue", () => ({ enqueueVaultCollection: jest.fn() }));
jest.mock("@/lib/onboarding/load-catalog", () => ({ loadCatalog: jest.fn(async () => ({})) }));
jest.mock("@/lib/onboarding/services", () => {
  const actual = jest.requireActual("@/lib/onboarding/services");
  return {
    ...actual,
    ensureClientAccount: jest.fn(async () => ({ id: "c1", created: true })),
    addProjectServices: jest.fn(async () => 0),
    listProjectServiceRows: jest.fn(async () => []),
  };
});

import prisma from "@/lib/prisma";
import { ClientAgencyConflictError, ensureClientAccount } from "@/lib/onboarding/services";
import { provisionProject, ProvisionError } from "@/lib/projects/provision";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ensure = ensureClientAccount as jest.Mock;

const KOGAN = { id: "kogan", name: "Kogan LLC", kind: "WHITE_LABEL" };
const MAGNET = { id: "agency_magnet", name: "Magnet Marketing", kind: "HOUSE" };

async function failure(p: Promise<unknown>): Promise<ProvisionError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProvisionError) return e;
    throw e;
  }
  throw new Error("expected a ProvisionError");
}

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: "u1", isActive: true });
  db.agency.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    [KOGAN, MAGNET].find((a) => a.id === where.id) ?? null,
  );
});

describe("provisionProject: the agency rule", () => {
  it("refuses a client project with no agency and creates nothing", async () => {
    const e = await failure(provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com" }));
    expect(e.statusCode).toBe(400);
    expect(e.message).toMatch(/agency/i);
    expect(db.project.create).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("refuses an agency that doesn't exist", async () => {
    const e = await failure(
      provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "nope" }),
    );
    expect(e.statusCode).toBe(400);
    expect(db.project.create).not.toHaveBeenCalled();
  });

  it("files the client under the named agency", async () => {
    const r = await provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" });
    expect(ensure.mock.calls[0][0]).toMatchObject({ businessName: "Acme", agencyId: "kogan" });
    expect(r.data).toMatchObject({ projectId: "p1", created: true, clientAccountId: "c1", agency: KOGAN });
    expect(db.project.create.mock.calls[0][0].data.clientAccountId).toBe("c1");
  });

  it("creates a white-label client with no email", async () => {
    await provisionProject({ name: "Acme", ownerId: "u1", agencyId: "kogan", kind: "CLIENT" });
    expect(ensure.mock.calls[0][0]).toMatchObject({ agencyId: "kogan", contactEmail: null });
  });

  it("treats a named agency as a client project even without an email", async () => {
    await provisionProject({ name: "Acme", ownerId: "u1", agencyId: "kogan" });
    expect(db.project.create.mock.calls[0][0].data.kind).toBe("CLIENT");
  });

  it("still needs an email for a Magnet client", async () => {
    const e = await failure(provisionProject({ name: "Acme", ownerId: "u1", agencyId: "agency_magnet" }));
    expect(e.statusCode).toBe(400);
    expect(e.message).toMatch(/email/i);
  });

  it("doesn't need an agency for an internal project", async () => {
    const r = await provisionProject({ name: "Team wiki", ownerId: "u1", kind: "INTERNAL" });
    expect(r.data.created).toBe(true);
    expect(r.data.agency).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });
});

describe("provisionProject: repeat purchases", () => {
  it("refuses when the existing project's client is under another agency", async () => {
    db.project.findUnique.mockResolvedValueOnce({
      id: "p0",
      clientAccountId: "c0",
      clientAccount: { agencyId: "agency_magnet" },
    });
    const e = await failure(
      provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" }),
    );
    expect(e.statusCode).toBe(409);
  });

  it("returns the existing project when the agency matches", async () => {
    db.project.findUnique.mockResolvedValueOnce({ id: "p0", clientAccountId: "c0", clientAccount: { agencyId: "kogan" } });
    const r = await provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ projectId: "p0", created: false, clientAccountId: "c0" });
    expect(ensure).not.toHaveBeenCalled();
    expect(db.project.create).not.toHaveBeenCalled();
  });

  it("finds a white-label client with no email by agency and business name, instead of a duplicate", async () => {
    db.clientAccount.findMany.mockResolvedValueOnce([
      { id: "c7", businessName: "ACME  ", project: { id: "p7" } },
      { id: "c8", businessName: "Other Co", project: { id: "p8" } },
    ]);
    const r = await provisionProject({ name: "Acme", ownerId: "u1", agencyId: "kogan" });
    expect(db.clientAccount.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: "kogan" });
    expect(r.data).toMatchObject({ projectId: "p7", created: false, clientAccountId: "c7" });
    expect(db.project.create).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("links a house project to a white-label client, moving it to the client's agency", async () => {
    db.project.findUnique.mockResolvedValueOnce({ id: "p0", agencyId: "agency_magnet", clientAccountId: null, clientAccount: null });
    await provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" });
    // Linking moves the house project to the client's agency with the client.
    expect(db.project.update).toHaveBeenCalledWith({ where: { id: "p0" }, data: { clientAccountId: expect.any(String), agencyId: "kogan" } });
  });

  it("won't pull another agency's client-less project into this agency", async () => {
    db.project.findUnique.mockResolvedValueOnce({ id: "p0", agencyId: "other", clientAccountId: null, clientAccount: null });
    await expect(
      provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("turns a same-client-other-agency clash into a 409", async () => {
    ensure.mockRejectedValueOnce(new ClientAgencyConflictError());
    const e = await failure(
      provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" }),
    );
    expect(e.statusCode).toBe(409);
  });
});

describe("provisionProject: adopting a keyless project", () => {
  it("doesn't touch another agency's project before refusing (intake can reach this)", async () => {
    db.project.findMany.mockResolvedValue([{ id: "pHouse", name: "Joe's Roofing", clientAccount: { agencyId: "agency_magnet" } }]);
    const e = await failure(
      provisionProject({ name: "Joe's Roofing", ownerId: "u1", clientEmail: "joe@roof.test", agencyId: "kogan" }),
    );
    expect(e.statusCode).toBe(409);
    expect(db.project.update).not.toHaveBeenCalled();
  });
});

describe("provisionProject: a project the portal made lazily (agency tasks)", () => {
  const lazy = { id: "pLazy", agencyId: "kogan", clientAccountId: "c1", clientEmail: null, clientDedupKey: null, clientAccount: { agencyId: "kogan" } };

  it("adopts the client's existing project instead of failing on clientAccountId", async () => {
    db.project.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) => (where.clientAccountId === "c1" ? lazy : null));
    const r = await provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" });
    expect(db.project.create).not.toHaveBeenCalled();
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ projectId: "pLazy", created: false, adopted: true, clientAccountId: "c1" });
    const set = db.project.update.mock.calls.map((c) => c[0]).find((a) => a.data.clientEmail)!;
    expect(set.where).toEqual({ id: "pLazy" });
    expect(set.data.clientEmail).toBe("jane@acme.com");
    expect(typeof set.data.clientDedupKey).toBe("string");
  });

  it("adopts on a clientAccountId clash at create (race)", async () => {
    let calls = 0;
    db.project.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) => (where.clientAccountId === "c1" && ++calls > 1 ? lazy : null));
    db.project.create.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    const r = await provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" });
    expect(r.data).toMatchObject({ projectId: "pLazy", adopted: true });
  });

  it("hands an agency-owned project to the team owner and adds the members, so the team can open it", async () => {
    db.project.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) =>
      where.clientAccountId === "c1" ? { ...lazy, owner: { role: "AGENCY" } } : null,
    );
    db.user.findMany.mockResolvedValue([{ id: "u3" }]);
    await provisionProject({ name: "Acme", ownerId: "u1", memberIds: ["u2"], departmentIds: ["d1"], clientEmail: "jane@acme.com", agencyId: "kogan" });
    const team = db.project.update.mock.calls.map((c) => c[0]).find((a) => a.data.members)!;
    expect(team.where).toEqual({ id: "pLazy" });
    expect(team.data.ownerId).toBe("u1");
    expect(team.data.members.connect).toEqual(expect.arrayContaining([{ id: "u1" }, { id: "u2" }, { id: "u3" }]));
    expect(team.data.departments).toEqual({ connect: [{ id: "d1" }] });
  });

  it("keeps a team owner on an adopted project", async () => {
    db.project.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) =>
      where.clientAccountId === "c1" ? { ...lazy, owner: { role: "MEMBER" } } : null,
    );
    await provisionProject({ name: "Acme", ownerId: "u1", clientEmail: "jane@acme.com", agencyId: "kogan" });
    const team = db.project.update.mock.calls.map((c) => c[0]).find((a) => a.data.members)!;
    expect(team.data.ownerId).toBeUndefined();
    expect(team.data.members.connect).toEqual([{ id: "u1" }]);
  });
});
