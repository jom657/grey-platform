/**
 * Create (or promote) the first ADMIN on an empty platform database (final
 * review I-3). Registration needs an invitation and invitations are emailed,
 * which OUTBOUND_MODE=off refuses, so on a fresh platform_prod nobody could
 * sign in. Never run `npm run db:seed` on prod instead (password123 admins and
 * demo clients).
 *
 * Usage (from a machine that can reach the database, DATABASE_URL = the
 * environment's web role):
 *   npm run admin:create -- --email jom@example.com --name "Jom"
 *   ADMIN_PASSWORD='...' npm run admin:create -- --email ... --name ...
 *
 * - Generates a strong random password unless ADMIN_PASSWORD is set (never pass
 *   it as an argument: shell history). A generated password is printed ONCE to
 *   stdout; store it in Vaultwarden straight away.
 * - Upserts the User: created as an active ADMIN, or an existing user with that
 *   email is promoted to ADMIN, re-activated and given the new password.
 * - bcryptjs, cost 12, the same hashing as sign-in and registration.
 * - Refuses unless DATABASE_URL is a platform_* database. Creates no demo data.
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

async function main(): Promise<void> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const { adminUpsertArgs, hashAdminPassword, parseAdminArgs, resolveAdminPassword } = await import("../src/lib/platform/admin-bootstrap");
  const args = parseAdminArgs(process.argv.slice(2));
  const { password, generated } = resolveAdminPassword(process.env);
  const passwordHash = await hashAdminPassword(password);

  const { default: prisma } = await import("../src/lib/prisma");
  try {
    const before = await prisma.user.findUnique({ where: { email: args.email }, select: { role: true } });
    const user = await prisma.user.upsert({ ...adminUpsertArgs(args, passwordHash), select: { id: true, email: true, role: true } });
    const db = new URL(process.env.DATABASE_URL!).pathname.slice(1);
    console.log(
      before
        ? `Promoted existing user ${user.email} (${user.id}) from ${before.role} to ${user.role} in ${db}, with a new password.`
        : `Created ${user.role} ${user.email} (${user.id}) in ${db}.`,
    );
    if (generated) {
      console.log("\nGenerated password (shown once; store it in Vaultwarden now, it can't be shown again):");
      console.log(password);
    } else {
      console.log("Password: the one in ADMIN_PASSWORD (not printed).");
    }
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error("create-admin failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
