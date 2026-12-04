/**
 * One-off: move "Reporting day: N" lines out of ClientAccount.notes into the
 * reportDay field (the import script used to write them into notes).
 *
 * Usage:
 *   npx tsx scripts/backfill-report-day.ts           # preview (reads only)
 *   npx tsx scripts/backfill-report-day.ts --apply   # write
 *
 * - Only clients whose reportDay is null and whose notes have a
 *   `Reporting day: N` line (N a whole number 1-31). Other lines are kept.
 * - Lines with a bad N are reported and left alone.
 * - Refuses unless DATABASE_URL is a platform_* database.
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { parseReportDay } from "../src/lib/clients/report-day";

const LINE = /^[ \t]*Reporting day:[ \t]*(.*?)[ \t]*$/im;

/** The day and the notes without that line, or null when there is no line. */
export function splitReportDay(notes: string): { raw: string; rest: string } | null {
  const m = LINE.exec(notes);
  if (!m) return null;
  const rest = notes.replace(new RegExp(`${LINE.source}\r?\n?`, "im"), "").trim();
  return { raw: m[1], rest };
}

async function main(): Promise<void> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const apply = process.argv.slice(2).includes("--apply");
  const { default: prisma } = await import("../src/lib/prisma");
  const db = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  console.log(`${apply ? "APPLY" : "PREVIEW"} against ${db}\n`);
  try {
    const clients = await prisma.clientAccount.findMany({
      where: { reportDay: null, notes: { contains: "Reporting day:", mode: "insensitive" } },
      select: { id: true, businessName: true, notes: true },
    });
    let changed = 0;
    let skipped = 0;
    for (const c of clients) {
      const parts = splitReportDay(c.notes ?? "");
      if (!parts) continue;
      let day: number | null;
      try {
        day = parseReportDay(parts.raw);
      } catch {
        day = null;
      }
      if (day === null) {
        skipped++;
        console.log(`skip     ${c.businessName}: "${parts.raw}" is not a day from 1 to 31`);
        continue;
      }
      if (apply) {
        await prisma.clientAccount.update({ where: { id: c.id }, data: { reportDay: day, notes: parts.rest || null } });
      }
      changed++;
      console.log(`${apply ? "updated " : "would set"} ${c.businessName}: reportDay ${day}`);
    }
    console.log(`\n${apply ? "Updated" : "Would update"} ${changed} clients; ${skipped} skipped.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
