import { compare } from "bcryptjs";
import {
  ADMIN_BCRYPT_COST,
  adminPasswordProblem,
  adminUpsertArgs,
  generateAdminPassword,
  hashAdminPassword,
  parseAdminArgs,
  resolveAdminPassword,
} from "@/lib/platform/admin-bootstrap";

describe("parseAdminArgs", () => {
  it("reads --email and --name (both forms), lower-casing the email", () => {
    expect(parseAdminArgs(["--email", "Jom@Example.com", "--name", "Jom"])).toEqual({ email: "jom@example.com", name: "Jom" });
    expect(parseAdminArgs(["--email=a@b.co", "--name=Ann Lee"])).toEqual({ email: "a@b.co", name: "Ann Lee" });
  });
  it("requires both, a plausible email and a non-empty name", () => {
    expect(() => parseAdminArgs(["--name", "Jom"])).toThrow(/--email/);
    expect(() => parseAdminArgs(["--email", "a@b.co"])).toThrow(/--name/);
    expect(() => parseAdminArgs(["--email", "not-an-email", "--name", "x"])).toThrow(/email/);
    expect(() => parseAdminArgs(["--email", "a@b.co", "--name", "  "])).toThrow(/--name/);
    expect(() => parseAdminArgs(["--email", "a@b.co", "--name", "x", "--role", "MEMBER"])).toThrow(/unknown/i);
  });
  it("never takes the password on the command line (shell history)", () => {
    expect(() => parseAdminArgs(["--email", "a@b.co", "--name", "x", "--password", "hunter2hunter2"])).toThrow(/ADMIN_PASSWORD/);
  });
});

describe("generateAdminPassword", () => {
  it("is long, URL-safe and different every time", () => {
    const a = generateAdminPassword();
    const b = generateAdminPassword();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(a).not.toBe(b);
  });
});

describe("adminPasswordProblem / resolveAdminPassword", () => {
  it("rejects short or demo passwords", () => {
    expect(adminPasswordProblem("short")).toMatch(/12/);
    expect(adminPasswordProblem("password123")).toMatch(/12|demo/);
    expect(adminPasswordProblem("password1234")).toMatch(/demo/);
    expect(adminPasswordProblem("a-strong-enough-pass")).toBeNull();
  });
  it("uses ADMIN_PASSWORD when set, else generates one", () => {
    expect(resolveAdminPassword({ ADMIN_PASSWORD: "a-strong-enough-pass" })).toEqual({ password: "a-strong-enough-pass", generated: false });
    const gen = resolveAdminPassword({});
    expect(gen.generated).toBe(true);
    expect(gen.password.length).toBeGreaterThanOrEqual(32);
    expect(resolveAdminPassword({ ADMIN_PASSWORD: "  " }).generated).toBe(true);
  });
  it("refuses a weak ADMIN_PASSWORD", () => {
    expect(() => resolveAdminPassword({ ADMIN_PASSWORD: "password123" })).toThrow(/ADMIN_PASSWORD/);
  });
});

describe("hashAdminPassword", () => {
  it("hashes with bcrypt at the app's cost (12), verifiable by the sign-in compare", async () => {
    expect(ADMIN_BCRYPT_COST).toBe(12);
    const hash = await hashAdminPassword("a-strong-enough-pass", 4);
    expect(hash).toMatch(/^\$2[aby]\$04\$/);
    expect(await compare("a-strong-enough-pass", hash)).toBe(true);
  });
});

describe("adminUpsertArgs", () => {
  it("creates or promotes the user to an active ADMIN, never agency staff", () => {
    expect(adminUpsertArgs({ email: "a@b.co", name: "Ann" }, "HASH")).toEqual({
      where: { email: "a@b.co" },
      create: { email: "a@b.co", name: "Ann", password: "HASH", role: "ADMIN", isActive: true },
      update: { name: "Ann", password: "HASH", role: "ADMIN", isActive: true, agencyId: null, agencyRole: null },
    });
  });
});
