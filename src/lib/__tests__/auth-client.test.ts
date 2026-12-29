/**
 * @jest-environment node
 */
// I4: signed-in end clients are view-only everywhere. auth() is null for CLIENT (as for
// AGENCY), so every server action and /api route that relies on it refuses a client;
// the client's one page reads them through clientAuth(), re-read from the database.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const mockBaseAuth = jest.fn();
jest.mock("next-auth", () => ({
  __esModule: true,
  default: jest.fn(() => ({ handlers: {}, auth: mockBaseAuth, signIn: jest.fn(), signOut: jest.fn() })),
}));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

const userFindUnique = jest.fn();
const projectFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique }, project: { findUnique: projectFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

const mockListProjectsPage = jest.fn();
jest.mock("@/lib/projects/list-page", () => ({ listProjectsPage: (...a: unknown[]) => mockListProjectsPage(...a) }));
jest.mock("@/lib/agencies/scope", () => ({
  getAgencyScope: jest.fn(async () => null),
  projectScopeWhere: jest.fn(() => ({})),
}));

// The pages' screens load next-auth's browser build, which Jest can't read.
jest.mock("next-auth/react", () => ({ useSession: jest.fn(), signIn: jest.fn(), signOut: jest.fn() }));

// Loading a page opens the job queues' connections, which would keep Jest running.
jest.mock("ioredis", () => ({ __esModule: true, default: class { on() { return this; } } }));
jest.mock("bullmq", () => ({ Queue: class { on() { return this; } }, Worker: class { on() { return this; } } }));

import { agencyAuth, auth, clientAuth } from "@/lib/auth";

beforeEach(() => jest.clearAllMocks());

const session = (role: string, id = "u1") => ({ user: { id, email: "a@b.test", role }, expires: "2099-01-01" });

const row = (role: string) => ({ name: "Pat", email: "a@b.test", role, isActive: true });

describe("auth()", () => {
  it("returns null for an active CLIENT session", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    await expect(auth()).resolves.toBeNull();
  });

  it("returns the session of an active team member", async () => {
    for (const role of ["ADMIN", "MANAGER", "MEMBER"]) {
      const s = session(role);
      mockBaseAuth.mockResolvedValue(s);
      userFindUnique.mockResolvedValue(row(role));
      await expect(auth()).resolves.toEqual(s);
    }
  });

  it.each([
    ["switched off", { isActive: false }],
    ["now an agency user", { role: "AGENCY" }],
    ["now a client", { role: "CLIENT" }],
  ])("is null for a team session whose user is %s", async (_case, change) => {
    for (const role of ["ADMIN", "MANAGER", "MEMBER"]) {
      mockBaseAuth.mockResolvedValue(session(role));
      userFindUnique.mockResolvedValue({ ...row(role), ...change });
      await expect(auth()).resolves.toBeNull();
    }
  });

  it("is null for a deleted user, and for a session without an id or role", async () => {
    mockBaseAuth.mockResolvedValue(session("ADMIN"));
    userFindUnique.mockResolvedValue(null);
    await expect(auth()).resolves.toBeNull();
    userFindUnique.mockResolvedValue(row("ADMIN"));
    for (const s of [session("ADMIN", ""), { user: { id: "u1" }, expires: "2099-01-01" }]) {
      mockBaseAuth.mockResolvedValue(s);
      await expect(auth()).resolves.toBeNull();
    }
  });

  it("gives the role the user has now, not the one they signed in with", async () => {
    mockBaseAuth.mockResolvedValue(session("ADMIN"));
    userFindUnique.mockResolvedValue(row("MEMBER"));
    await expect(auth()).resolves.toMatchObject({ user: { id: "u1", role: "MEMBER" } });
  });

  it("lets nobody in when the database can't answer", async () => {
    mockBaseAuth.mockResolvedValue(session("ADMIN"));
    userFindUnique.mockRejectedValue(new Error("database down"));
    await expect(auth()).rejects.toThrow("database down");
  });

  it("reads nothing for AGENCY, CLIENT and no session", async () => {
    for (const s of [session("AGENCY"), session("CLIENT"), null]) {
      mockBaseAuth.mockResolvedValue(s);
      await expect(auth()).resolves.toBeNull();
    }
    expect(userFindUnique).not.toHaveBeenCalled();
  });

  it("is still null for AGENCY", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    await expect(auth()).resolves.toBeNull();
  });
});

describe("clientAuth()", () => {
  it("returns the user id for an active CLIENT, re-read from the database", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "CLIENT", isActive: true });
    await expect(clientAuth()).resolves.toEqual({ userId: "u1" });
    expect(userFindUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "u1" } }));
  });

  it("is null for an inactive CLIENT", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "CLIENT", isActive: false });
    await expect(clientAuth()).resolves.toBeNull();
  });

  it("is null when the database says the user is no longer CLIENT", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "MEMBER", isActive: true });
    await expect(clientAuth()).resolves.toBeNull();
  });

  it("is null when the user no longer exists", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    userFindUnique.mockResolvedValue(null);
    await expect(clientAuth()).resolves.toBeNull();
  });

  it("is null for team and AGENCY sessions, a CLIENT session without an id, and no session, without reading the database", async () => {
    for (const s of [session("ADMIN"), session("MEMBER"), session("AGENCY"), session("CLIENT", ""), null]) {
      mockBaseAuth.mockResolvedValue(s);
      await expect(clientAuth()).resolves.toBeNull();
    }
    expect(userFindUnique).not.toHaveBeenCalled();
  });

  it("does not make a CLIENT an agency user", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    await expect(agencyAuth()).resolves.toBeNull();
  });
});

describe("legacy CLIENT paths now refuse", () => {
  it("loadProjectsPage (used to list a client's own projects) returns empty for a CLIENT, reading nothing", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    const { loadProjectsPage } = await import("@/actions/projects-list");
    await expect(loadProjectsPage()).resolves.toEqual({ items: [], nextCursor: null, total: 0 });
    expect(mockListProjectsPage).not.toHaveBeenCalled();
  });

  it("loadProjectsPage still serves the team", async () => {
    mockBaseAuth.mockResolvedValue(session("MEMBER"));
    userFindUnique.mockResolvedValue(row("MEMBER"));
    mockListProjectsPage.mockResolvedValue({ items: [{ id: "p1" }], nextCursor: null, total: 1 });
    const { loadProjectsPage } = await import("@/actions/projects-list");
    await expect(loadProjectsPage()).resolves.toMatchObject({ total: 1 });
  });

  it("GET /api/projects/[projectId] answers 401 for a CLIENT, reading nothing", async () => {
    mockBaseAuth.mockResolvedValue(session("CLIENT"));
    const { GET } = await import("@/app/api/projects/[projectId]/route");
    const res = await GET(new Request("http://localhost/api/projects/p1"), { params: Promise.resolve({ projectId: "p1" }) });
    expect(res.status).toBe(401);
    expect(projectFindUnique).not.toHaveBeenCalled();
  });
});

describe("a team member who was switched off", () => {
  beforeEach(() => {
    mockBaseAuth.mockResolvedValue(session("MEMBER"));
    userFindUnique.mockResolvedValue({ ...row("MEMBER"), isActive: false });
  });

  it("gets nothing from a server action", async () => {
    const { loadProjectsPage } = await import("@/actions/projects-list");
    await expect(loadProjectsPage()).resolves.toEqual({ items: [], nextCursor: null, total: 0 });
    expect(mockListProjectsPage).not.toHaveBeenCalled();
  });

  it("gets 401 from an API route", async () => {
    const { GET } = await import("@/app/api/projects/[projectId]/route");
    const res = await GET(new Request("http://localhost/api/projects/p1"), { params: Promise.resolve({ projectId: "p1" }) });
    expect(res.status).toBe(401);
    expect(projectFindUnique).not.toHaveBeenCalled();
  });

  // Next.js doesn't run the layout again on a click between pages, so the page itself has to send them.
  it.each([
    ["my tasks", () => import("@/app/(dashboard)/my-tasks/page")],
    ["the home page", () => import("@/app/(dashboard)/dashboard/page")],
    ["projects", () => import("@/app/(dashboard)/projects/page")],
    ["a project", () => import("@/app/(dashboard)/projects/[projectId]/page")],
    ["a board", () => import("@/app/(dashboard)/projects/[projectId]/[subprojectId]/page")],
    ["agencies", () => import("@/app/(dashboard)/admin/agencies/page")],
  ])("is sent to sign-in from %s", async (_name, load) => {
    const Page = (await load()).default as (p: unknown) => Promise<unknown>;
    const props = { params: Promise.resolve({ projectId: "p1", subprojectId: "s1" }), searchParams: Promise.resolve({}) };
    await expect(Page(props)).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
  });

  it("is refused by the shared team checks", async () => {
    const { rejectIfClient } = await import("@/lib/role-guards");
    await expect(rejectIfClient()).resolves.toEqual({ ok: false, error: "Unauthorized" });
    const { requireAdminOrManager } = await import("@/lib/agents/auth");
    await expect(requireAdminOrManager()).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
  });
});

describe("clientAuth() stays on the client surface", () => {
  const SRC = join(__dirname, "..", "..");
  const ALLOWED = new Set(["lib/auth.ts", "app/(client)/my-report/page.tsx", "app/(auth)/client-login/page.tsx"]);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return name === "__tests__" || name === "generated" ? [] : walk(p);
      return /\.(ts|tsx)$/.test(name) ? [p] : [];
    });

  it("is used only by /my-report and /client-login (never an action or /api route)", () => {
    const users = walk(SRC)
      .filter((f) => /\bclientAuth\b/.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f).replace(/\\/g, "/"));
    expect(users.filter((f) => !ALLOWED.has(f))).toEqual([]);
  });

  it("baseAuth (which skips the CLIENT and AGENCY fence) is used only by lib/auth.ts and the proxy", () => {
    const BASE_ALLOWED = new Set(["lib/auth.ts", "proxy.ts"]);
    const users = walk(SRC)
      .filter((f) => /\bbaseAuth\b/.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f).replace(/\\/g, "/"));
    expect(users.filter((f) => !BASE_ALLOWED.has(f))).toEqual([]);
  });
});
