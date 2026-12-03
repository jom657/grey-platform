// Pure parts of scripts/create-admin.ts (final review I-3): the first ADMIN on
// an empty platform_prod. Registration needs an invitation, and invitations are
// emailed, which OUTBOUND_MODE=off refuses, so the first admin is written
// directly. Never the demo seed (password123 admins and demo clients).
import { randomBytes } from "node:crypto";
import { hash } from "bcryptjs";

/** Same cost as every password hash in the app (src/actions/auth.ts, users.ts, profile.ts). */
export const ADMIN_BCRYPT_COST = 12;

export interface AdminArgs {
  email: string;
  name: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseAdminArgs(argv: string[]): AdminArgs {
  let email: string | undefined;
  let name: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const m = arg.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (m?.[1] === "password") throw new Error("Don't pass the password on the command line; set ADMIN_PASSWORD or let the script generate one");
    if (!m || (m[1] !== "email" && m[1] !== "name")) throw new Error(`unknown argument ${arg} (use --email <address> --name <name>)`);
    const value = m[2] ?? argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${m[1]} needs a value`);
    if (m[1] === "email") email = value;
    else name = value;
  }
  if (!email) throw new Error("--email is required");
  if (name === undefined || !name.trim()) throw new Error("--name is required");
  const normalized = email.trim().toLowerCase();
  if (!EMAIL_RE.test(normalized)) throw new Error(`--email doesn't look like an email address`);
  return { email: normalized, name: name.trim() };
}

/** 32 URL-safe characters from 24 random bytes (192 bits). */
export function generateAdminPassword(): string {
  return randomBytes(24).toString("base64url");
}

const DEMO_PASSWORDS = /^(password|admin|changeme|letmein|123456)/i;

/** Why a supplied password is too weak, or null. */
export function adminPasswordProblem(password: string): string | null {
  if (password.length < 12) return "must be at least 12 characters";
  if (DEMO_PASSWORDS.test(password)) return "must not be a demo or default password";
  return null;
}

/** ADMIN_PASSWORD when set (checked), else a generated one. */
export function resolveAdminPassword(env: Record<string, string | undefined>): { password: string; generated: boolean } {
  const supplied = env.ADMIN_PASSWORD;
  if (supplied && supplied.trim()) {
    const problem = adminPasswordProblem(supplied);
    if (problem) throw new Error(`ADMIN_PASSWORD ${problem}`);
    return { password: supplied, generated: false };
  }
  return { password: generateAdminPassword(), generated: true };
}

export function hashAdminPassword(password: string, cost = ADMIN_BCRYPT_COST): Promise<string> {
  return hash(password, cost);
}

/** The prisma.user.upsert arguments: create, or promote and reset, an active ADMIN (never agency staff). */
export function adminUpsertArgs(args: AdminArgs, passwordHash: string) {
  return {
    where: { email: args.email },
    create: { email: args.email, name: args.name, password: passwordHash, role: "ADMIN" as const, isActive: true },
    update: { name: args.name, password: passwordHash, role: "ADMIN" as const, isActive: true, agencyId: null, agencyRole: null },
  };
}
