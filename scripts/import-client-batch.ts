/**
 * One-off import of an agency batch (agencies + their clients) from a JSON
 * file prepared from a partner's spreadsheet. Not a feature: Jom uploads the
 * sheet in chat, Claude turns it into JSON, this loads it.
 *
 * Usage:
 *   npx tsx scripts/import-client-batch.ts <batch.json>           # preview (reads only)
 *   npx tsx scripts/import-client-batch.ts <batch.json> --apply   # create
 *
 * JSON: [{ businessName, website, agency, reportingDay, gaLogin, gbpLogin,
 *          gbpLink, blogs, backendUrl }]
 *
 * - Refuses unless DATABASE_URL is a platform_* database.
 * - Idempotent: an agency is matched by name, a client by agency + business
 *   name (case-insensitive); existing rows are skipped, never changed.
 * - Agencies are created like createAgency (WHITE_LABEL, default features).
 * - Clients get name, website, agency and reporting day (`reportDay`, or
 *   `reportingDay`; a bad value fails the run); blog approval and the sheet's
 *   Google logins go in notes until those have real fields.
 * - Sends nothing and connects nothing. Drive folders and Vault collections
 *   are not queued here.
 */
import "dotenv/config";
import fs from "node:fs";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { parseReportDay } from "../src/lib/clients/report-day";

type Row = {
  businessName: string;
  website: string | null;
  agency: string;
  reportingDay?: string;
  reportDay?: string;
  gaLogin?: string;
  gbpLogin?: string;
  gbpLink?: string;
  gaId?: string;
  gbpId?: string;
  blogs?: string;
  backendUrl?: string;
};

function notesFor(r: Row, dayInNotes: number | null): string {
  const lines = [
    "Imported from an agency batch sheet.",
    dayInNotes !== null && `Reporting day: ${dayInNotes}`,
    r.blogs && `Blogs: ${r.blogs}`,
    r.gaId && `Google Analytics ID (sheet): ${r.gaId}`,
    r.gbpId && `GBP ID (sheet): ${r.gbpId}`,
    r.gaLogin && `GA/GSC Google login (sheet): ${r.gaLogin}`,
    r.gbpLogin && `GBP Google login (sheet): ${r.gbpLogin}`,
    r.gbpLink && `GBP link: ${r.gbpLink}`,
    r.backendUrl && `Website backend: ${r.backendUrl}`,
  ];
  return lines.filter(Boolean).join("\n");
}

async function main(): Promise<void> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const [file, ...flags] = process.argv.slice(2);
  if (!file) throw new Error("Usage: import-client-batch.ts <batch.json> [--apply]");
  const apply = flags.includes("--apply");
  const rows = JSON.parse(fs.readFileSync(file, "utf8")) as Row[];
  const days = rows.map((r) => {
    try {
      return parseReportDay(r.reportDay ?? r.reportingDay);
    } catch {
      return undefined;
    }
  });
  const bad = rows.flatMap((r, i) =>
    days[i] === undefined
      ? [`Row ${i + 1} (${r.businessName}): reporting day "${r.reportDay ?? r.reportingDay}" isn't a day of the month (1-31)`]
      : [],
  );
  if (bad.length) throw new Error(bad.join("\n"));

  const { default: prisma } = await import("../src/lib/prisma");
  const { DEFAULT_AGENCY_FEATURES } = await import("../src/lib/agencies/constants");
  const db = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  console.log(`${apply ? "APPLY" : "PREVIEW"} against ${db}: ${rows.length} rows`);
  // platform_prod may not have the reportDay column yet (Task 2 migration): then the day goes in notes.
  const cols = await prisma.$queryRaw<{ n: number }[]>`
    SELECT 1 AS n FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'ClientAccount' AND column_name = 'reportDay'`;
  const hasReportDay = cols.length > 0;
  console.log(`reportDay column: ${hasReportDay ? "present" : "missing → stored in notes"}\n`);

  try {
    const agencyNames = [...new Set(rows.map((r) => r.agency))];
    const agencyIds = new Map<string, string | null>();
    for (const name of agencyNames) {
      const found = await prisma.agency.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true } });
      if (found) {
        agencyIds.set(name, found.id);
        console.log(`agency  exists   ${name}`);
      } else if (apply) {
        const created = await prisma.agency.create({
          data: { name, brandName: name, kind: "WHITE_LABEL", features: DEFAULT_AGENCY_FEATURES },
          select: { id: true },
        });
        agencyIds.set(name, created.id);
        console.log(`agency  created  ${name}`);
      } else {
        agencyIds.set(name, null);
        console.log(`agency  new      ${name}`);
      }
    }
    console.log("");

    let created = 0;
    let skipped = 0;
    for (const [i, r] of rows.entries()) {
      const day = days[i] ?? null;
      const agencyId = agencyIds.get(r.agency) ?? null;
      const existing = agencyId
        ? await prisma.clientAccount.findFirst({
            where: { agencyId, businessName: { equals: r.businessName, mode: "insensitive" } },
            select: { id: true },
          })
        : null;
      const tag = `${r.agency.padEnd(22)} ${r.businessName}${r.website ? "" : "  (no website)"}`;
      if (existing) {
        skipped++;
        console.log(`client  exists   ${tag}`);
        continue;
      }
      if (apply) {
        await prisma.clientAccount.create({
          data: {
            businessName: r.businessName,
            website: r.website,
            agencyId: agencyId!,
            ...(hasReportDay ? { reportDay: day } : {}),
            notes: notesFor(r, hasReportDay ? null : day),
          },
          select: { id: true },
        });
        console.log(`client  created  ${tag}`);
      } else {
        console.log(`client  new      ${tag}`);
      }
      created++;
    }
    console.log(`\n${apply ? "Created" : "Would create"} ${created} clients; ${skipped} already there.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
