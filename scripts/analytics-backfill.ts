/**
 * Analytics backfill, now: loads the last 60 days for every linked source that
 * doesn't have them yet (Search Console, GA4, Google Ads, LSA, Business
 * Profile), then exits. No nightly fetch, no background worker: run it when you
 * want the history in (Jom, 2026-12-05).
 *
 * Same sources the background backfill would take: active ids of ACTIVE
 * clients whose agency has tool:analytics. Re-runnable: a source whose history
 * already reaches 60 days back is skipped, and a run that stops part-way
 * resumes where it left off. Reads only from the source APIs (nothing is sent),
 * so OUTBOUND_MODE doesn't matter. The hours window doesn't apply; the database
 * disk check does.
 *
 * Usage (in the Railway container):
 *   DATABASE_URL="$MIGRATE_DATABASE_URL" DB_POOL_MAX=2 npm run analytics:backfill
 *   ... npm run analytics:backfill -- --client <ClientAccount id>
 *
 * Refuses unless DATABASE_URL is a platform_* database. Never prints tokens or
 * secrets. Exit: 0 everything loaded (or nothing to do), 2 some source failed
 * or was skipped (see its line; run again after fixing it).
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { redactSecrets } from "../src/lib/platform/redact-secrets";

function parseArgs(argv: string[]): { clientId?: string; help: boolean } {
  const out: { clientId?: string; help: boolean } = { help: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--help" || argv[i] === "-h") out.help = true;
    else if (argv[i] === "--client") out.clientId = argv[++i];
    else throw new Error(`Unknown option ${argv[i]} (try --help)`);
  }
  return out;
}

async function main(): Promise<number> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("Usage: npm run analytics:backfill [-- --client <ClientAccount id>]");
    return 0;
  }

  const { default: prisma } = await import("../src/lib/prisma");
  const { runBackfillsNow, BACKFILL_DAYS } = await import("../src/lib/analytics-store/jobs");
  try {
    if (args.clientId) {
      const exists = await prisma.clientAccount.findUnique({ where: { id: args.clientId }, select: { id: true } });
      if (!exists) {
        console.error(`No ClientAccount with id ${args.clientId}`);
        return 2;
      }
    }
    const days = Math.max(...Object.values(BACKFILL_DAYS).map((d) => d ?? 0));
    console.log(`Backfilling the last ${days} days${args.clientId ? ` for ${args.clientId}` : ""}…\n`);
    const r = await runBackfillsNow({ clientAccountId: args.clientId, log: (l) => console.log(redactSecrets(l)) });
    if (r.jobs === 0) {
      console.log(
        "Nothing to backfill: every linked source already reaches back far enough.\n" +
          "(Only active clients of agencies with Analytics turned on, with ids picked on their Data sources card, are included.)",
      );
      return 0;
    }
    console.log(`\nDone: ${r.loaded} of ${r.jobs} loaded${r.failed ? `, ${r.failed} failed or skipped (see above; run again after fixing)` : ""}.`);
    return r.failed ? 2 : 0;
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error("analytics backfill failed:", redactSecrets(err instanceof Error ? err.message : String(err)));
    process.exit(2);
  },
);
