/** Who may enter Websites: our team only, decided by the User row, and nobody while the module is off. */
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));
const findUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: (a: unknown) => findUnique(a) } } }));

import { NOT_FOUND, websiteUser } from "../access";

type Row = { id?: string; name?: string | null; email?: string; role: string; isActive: boolean };

const signedIn = (user: { id: string; role?: string } | null) => auth.mockResolvedValue(user ? { user } : null);
// Answers only for the asked id, so a lookup by anything else finds nobody.
const dbUser = (row: Row | null) =>
  findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    row && where.id === "u1" ? { email: "ana@example.test", name: null, ...row } : null,
  );
const moduleOff = (key: string) => {
  process.env.PLATFORM_ENABLED_MODULES = (process.env.PLATFORM_ENABLED_MODULES ?? "")
    .split(",")
    .filter((k) => k !== key)
    .join(",");
};

const OLD = process.env.PLATFORM_ENABLED_MODULES;
beforeEach(() => {
  jest.resetAllMocks();
  process.env.PLATFORM_ENABLED_MODULES = "websites";
});
afterAll(() => {
  if (OLD === undefined) delete process.env.PLATFORM_ENABLED_MODULES;
  else process.env.PLATFORM_ENABLED_MODULES = OLD;
});

it.each(["ADMIN", "MANAGER", "MEMBER"])("lets %s in", async (role) => {
  signedIn({ id: "u1" });
  dbUser({ id: "u1", name: "Ana", role, isActive: true });
  expect(await websiteUser()).toEqual({ userId: "u1", name: "Ana", role });
});

it("goes by the User row, not the session's role", async () => {
  signedIn({ id: "u1", role: "CLIENT" });
  dbUser({ id: "u1", name: "Ana", role: "MEMBER", isActive: true });
  expect(await websiteUser()).toEqual({ userId: "u1", name: "Ana", role: "MEMBER" });
});

it("uses the email when the user has no name", async () => {
  signedIn({ id: "u1" });
  dbUser({ id: "u1", name: null, email: "ana@example.test", role: "ADMIN", isActive: true });
  expect((await websiteUser())?.name).toBe("ana@example.test");
});

it.each([
  ["someone now an agency owner", { role: "AGENCY", isActive: true }],
  ["someone now a client", { role: "CLIENT", isActive: true }],
  ["someone switched off", { role: "ADMIN", isActive: false }],
  ["a deleted user", null],
])("refuses %s whose old session still says MEMBER", async (_who, row) => {
  signedIn({ id: "u1", role: "MEMBER" });
  dbUser(row);
  expect(await websiteUser()).toBeNull();
});

it("refuses a signed-out visitor", async () => {
  signedIn(null);
  expect(await websiteUser()).toBeNull();
  expect(findUnique).not.toHaveBeenCalled();
});

it("refuses everyone while the module is off", async () => {
  moduleOff("websites");
  signedIn({ id: "u1" });
  dbUser({ id: "u1", name: "Ana", role: "ADMIN", isActive: true });
  expect(await websiteUser()).toBeNull();
});

it("lets a database error through instead of letting anyone in", async () => {
  signedIn({ id: "u1" });
  findUnique.mockRejectedValue(new Error("db down"));
  await expect(websiteUser()).rejects.toThrow("db down");
});

it("says only that nothing is there", () => {
  expect(NOT_FOUND).toBe("Not found.");
});
