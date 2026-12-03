import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { buildCatalogFromConstants } from "../src/lib/onboarding/catalog";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

// FieldType (legacy string union) → QuestionType enum value.
const FIELD_TYPE_TO_ENUM: Record<string, string> = {
  text: "text",
  textarea: "textarea",
  url: "url",
  select: "select",
  multiselect: "multiselect",
  boolean: "boolean",
  date: "date",
  file: "file",
  "grant-access": "grantAccess",
};

// Idempotent: upserts every group/offering/section/question/link by stable key.
// Safe to re-run — updates in place, never duplicates.
export async function seedOnboardingCatalog(prisma: PrismaClient): Promise<void> {
  const c = buildCatalogFromConstants();

  // 1) Sections + their questions
  const sectionIdByKey: Record<string, string> = {};
  for (const key of Object.keys(c.sectionsByKey)) {
    const sec = c.sectionsByKey[key];
    const row = await prisma.formSection.upsert({
      where: { key },
      update: { title: sec.title, description: sec.description ?? null, alwaysInclude: sec.alwaysInclude, position: sec.position },
      create: { key, title: sec.title, description: sec.description ?? null, alwaysInclude: sec.alwaysInclude, position: sec.position },
    });
    sectionIdByKey[key] = row.id;
    for (let i = 0; i < sec.fields.length; i++) {
      const f = sec.fields[i];
      await prisma.question.upsert({
        where: { sectionId_key: { sectionId: row.id, key: f.key } },
        update: {
          label: f.label, type: FIELD_TYPE_TO_ENUM[f.type] as never, help: f.help ?? null,
          placeholder: f.placeholder ?? null, required: f.required ?? false,
          options: f.options ?? [], link: f.link ?? null, frontPageKey: null,
          instructions: f.instructions ?? [], grantTo: f.grantTo ?? null, position: i,
        },
        create: {
          sectionId: row.id, key: f.key, label: f.label, type: FIELD_TYPE_TO_ENUM[f.type] as never,
          help: f.help ?? null, placeholder: f.placeholder ?? null, required: f.required ?? false,
          options: f.options ?? [], link: f.link ?? null, frontPageKey: null,
          instructions: f.instructions ?? [], grantTo: f.grantTo ?? null, position: i,
        },
      });
    }
  }

  // 2) Groups + offerings + offering→section links
  for (const g of c.groups) {
    const grp = await prisma.serviceGroup.upsert({
      where: { key: g.key },
      update: { label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence as never, internalOnly: g.internalOnly, position: g.position },
      create: { key: g.key, label: g.label, blurb: g.blurb, defaultCadence: g.defaultCadence as never, internalOnly: g.internalOnly, position: g.position },
    });
    for (const off of c.offeringsByGroup[g.key] ?? []) {
      const offering = await prisma.offering.upsert({
        where: { groupId_key: { groupId: grp.id, key: off.key } },
        update: { label: off.label, blurb: off.blurb ?? null, priceCents: off.priceCents, priceLabel: off.priceLabel ?? null, cadence: (off.cadence ?? null) as never, position: off.position },
        create: { groupId: grp.id, key: off.key, label: off.label, blurb: off.blurb ?? null, priceCents: off.priceCents, priceLabel: off.priceLabel ?? null, cadence: (off.cadence ?? null) as never, position: off.position },
      });
      for (let i = 0; i < off.sectionKeys.length; i++) {
        const sectionId = sectionIdByKey[off.sectionKeys[i]];
        if (!sectionId) continue;
        await prisma.offeringSection.upsert({
          where: { offeringId_sectionId: { offeringId: offering.id, sectionId } },
          update: { position: i },
          create: { offeringId: offering.id, sectionId, position: i },
        });
      }
    }
  }
}

// Direct execution: `npx tsx prisma/seed-onboarding-catalog.ts`
void (async () => {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    await seedOnboardingCatalog(prisma);
    console.log("onboarding catalog seeded");
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
})();
