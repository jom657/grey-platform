/**
 * Demo data for the AI visibility UI: four monthly checks for a client (about 90, 60, 30 and 2 days
 * ago, the score improving), each with fake answers from ChatGPT, Gemini and Google AI Mode, and turns
 * `tool:ai-visibility` on for the client's agency. Never calls any provider.
 *
 * Usage:
 *   npx tsx scripts/seed-ai-visibility-demo.ts <clientAccountId>
 *
 * - Idempotent: run ids are fixed per client (`demo-ai-vis-<clientId>-<n>`); re-running replaces them.
 * - Questions come from the client's Brain (services x areas) when it has services, else a plumber set.
 * - Refuses unless DATABASE_URL is a platform_* database, and refuses platform_prod (it would turn the
 *   paid feature on for a real agency and put fake checks in a real client's report).
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { AI_VISIBILITY_FEATURE } from "../src/lib/agencies/constants";
import { buildQuestions } from "../src/lib/ai-visibility/questions";
import { ENGINES, type AiCell, type AiVisibilityResults } from "../src/lib/ai-visibility/types";
import type { ClientBrain } from "../src/lib/clients/brain";

const DAY_MS = 86_400_000;
const AGES = [90, 60, 30, 2];
const RIVALS = ["Rapid Rooter Plumbing", "Lone Star Pipe & Drain", "Capitol City Plumbers", "Blue Wave Plumbing"];
const SITES = ["yelp.com", "angi.com", "bbb.org", "reddit.com", "nextdoor.com", "homeadvisor.com"];
const FALLBACK = [
  { text: "Who's the best company for plumbing repair in Austin, TX?", service: "Plumbing repair", city: "Austin, TX" },
  { text: "Can you recommend someone for water heater repair near Austin, TX?", service: "Water heater repair", city: "Austin, TX" },
  { text: "Who's the best company for drain cleaning in Round Rock, TX?", service: "Drain cleaning", city: "Round Rock, TX" },
  { text: "Can you recommend someone for emergency plumbing near Round Rock, TX?", service: "Emergency plumbing", city: "Round Rock, TX" },
  { text: "Who's the best company for plumbing repair in Cedar Park, TX?", service: "Plumbing repair", city: "Cedar Park, TX" },
  { text: "Can you recommend someone for water heater repair near Cedar Park, TX?", service: "Water heater repair", city: "Cedar Park, TX" },
];

/** Deterministic: later checks find the client in more cells. */
function fakeResults(name: string, domain: string | null, questions: { text: string; service: string; city: string | null }[], level: number): AiVisibilityResults {
  const qs = questions.map((q, qi) => ({
    ...q,
    cells: ENGINES.map((engine, ei): AiCell => {
      const seed = (qi * 7 + ei * 3) % 10;
      const errored = seed === 9 && level < 2;
      const found = !errored && seed < 2 + Math.round(level * 1.5);
      const how = found ? (domain && seed % 2 === 0 ? "link" : "name") : null;
      return {
        engine,
        status: errored ? "error" : "ok",
        found,
        how,
        snippet: found ? `For ${q.service.toLowerCase()}, ${name} is a well-reviewed local option with fast response times.` : null,
        named: errored ? [] : [RIVALS[seed % RIVALS.length], RIVALS[(seed + 1) % RIVALS.length]],
        sources: errored ? [] : [SITES[seed % SITES.length], SITES[(seed + 2) % SITES.length]],
      };
    }),
  }));
  const engines = ENGINES.map((engine, ei) => {
    const cells = qs.map((q) => q.cells[ei]).filter((c) => c.status === "ok");
    return { engine, answers: cells.length, found: cells.filter((c) => c.found).length };
  });
  return { v: 1, brand: { names: [name.toLowerCase()], domain }, questions: qs, engines };
}

async function main(): Promise<void> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const clientId = process.argv[2];
  if (!clientId) {
    console.error("Usage: npx tsx scripts/seed-ai-visibility-demo.ts <clientAccountId>");
    process.exit(1);
  }
  const db = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  if (db === "platform_prod") {
    console.error("Refusing to seed demo AI visibility data into platform_prod.");
    process.exit(1);
  }
  const { default: prisma } = await import("../src/lib/prisma");
  try {
    const client = await prisma.clientAccount.findUnique({
      where: { id: clientId },
      select: { id: true, businessName: true, website: true, brain: true, serviceArea: true, address: true, agency: { select: { id: true, name: true, features: true } } },
    });
    if (!client) throw new Error(`No client ${clientId} in ${db}`);
    console.log(`Seeding demo AI visibility checks in ${db} for ${client.businessName} (${client.agency.name})`);

    if (!client.agency.features.includes(AI_VISIBILITY_FEATURE)) {
      await prisma.agency.update({ where: { id: client.agency.id }, data: { features: { push: AI_VISIBILITY_FEATURE } } });
      console.log(`  turned on ${AI_VISIBILITY_FEATURE} for ${client.agency.name}`);
    } else {
      console.log(`  ${AI_VISIBILITY_FEATURE} already on for ${client.agency.name}`);
    }

    const built = buildQuestions({ brain: (client.brain ?? null) as ClientBrain | null, serviceArea: client.serviceArea, address: client.address });
    const questions = built.length ? built : FALLBACK;
    let domain: string | null = null;
    try {
      domain = client.website ? new URL(client.website.startsWith("http") ? client.website : `https://${client.website}`).hostname.replace(/^www\./, "") : null;
    } catch {
      domain = null;
    }

    const removed = await prisma.aiVisibilityRun.deleteMany({ where: { id: { startsWith: `demo-ai-vis-${client.id}-` } } });
    const now = Date.now();
    for (const [level, age] of AGES.entries()) {
      const results = fakeResults(client.businessName, domain, questions, level);
      const answers = results.engines.reduce((n, e) => n + e.answers, 0);
      const found = results.engines.reduce((n, e) => n + e.found, 0);
      const startedAt = new Date(now - age * DAY_MS);
      await prisma.aiVisibilityRun.create({
        data: {
          id: `demo-ai-vis-${client.id}-${level}`,
          clientAccountId: client.id,
          trigger: "SCHEDULED",
          status: "DONE",
          startedAt,
          finishedAt: new Date(startedAt.getTime() + 90_000),
          answers,
          found,
          score: answers ? found / answers : 0,
          results,
          costUsd: Math.round(questions.length * ENGINES.length * 0.004 * 10_000) / 10_000,
        },
      });
      console.log(`  check ${age} days ago: ${found} of ${answers} answers`);
    }
    console.log(`  ${removed.count} old demo checks replaced; ${questions.length} questions (${built.length ? "from the Client Brain" : "demo set"})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
