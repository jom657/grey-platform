/**
 * Demo data for the Map rank grid UI: one 7×7, 3-mile grid with 3 keywords for a client, a
 * baseline scan ~60 days ago and a latest scan ~2 days ago (fake, improving ranks, some not in
 * the top 20) with 3 competitors, and turns `tool:map-grids` on for the client's agency.
 * Never calls any scan provider.
 *
 * Usage:
 *   npx tsx scripts/seed-map-grid-demo.ts <clientAccountId>
 *
 * - Idempotent: the grid id is fixed per client (`demo-map-grid-<clientId>`); re-running
 *   resets that grid and replaces its scans.
 * - Refuses unless DATABASE_URL is a platform_* database, and refuses platform_prod (it would turn
 *   the paid feature on for a real agency and put fake scans in a real client's report).
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { MAP_GRID_FEATURE } from "../src/lib/agencies/constants";
import { gridPoints } from "../src/lib/map-grids/geometry";
import { summariseKeyword } from "../src/lib/map-grids/summary";
import { estimateScanCostUsd } from "../src/lib/map-grids/constants";
import type { StoredCompetitor } from "../src/lib/map-grids/types";

const DAY_MS = 86_400_000;
const SIZE = 7;
const RADIUS = 3;
const CENTER = { lat: 30.2672, lng: -97.7431 };
const KEYWORDS = ["plumber near me", "emergency plumber", "water heater repair"];

/** Deterministic fake ranks: worse further from the centre, better in the latest scan. */
export function fakeRanks(size: number, keywordIndex: number, latest: boolean): (number | null)[] {
  const half = (size - 1) / 2;
  const ranks: (number | null)[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const d = Math.hypot(row - half, col - half);
      const jitter = (row * 7 + col * 13 + keywordIndex * 5) % 5;
      const raw = latest ? 1 + d * 1.6 + jitter * 0.8 + keywordIndex : 5 + d * 3 + jitter + keywordIndex * 2;
      const rank = Math.max(1, Math.round(raw));
      ranks.push(rank > 20 ? null : rank);
    }
  }
  return ranks;
}

function competitors(latest: boolean): StoredCompetitor[] {
  return [
    { placeId: "demo-comp-1", title: "Rapid Rooter Plumbing", rating: 4.8, reviews: 412, avgRank: latest ? 3.4 : 2.6, beatsInTop3: latest ? 14 : 27 },
    { placeId: "demo-comp-2", title: "Lone Star Pipe & Drain", rating: 4.6, reviews: 238, avgRank: latest ? 5.1 : 4.2, beatsInTop3: latest ? 9 : 18 },
    { placeId: "demo-comp-3", title: "Capitol City Plumbers", rating: 4.3, reviews: 97, avgRank: latest ? 7.8 : 6.9, beatsInTop3: latest ? 4 : 11 },
  ];
}

async function main(): Promise<void> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const clientId = process.argv[2];
  if (!clientId) {
    console.error("Usage: npx tsx scripts/seed-map-grid-demo.ts <clientAccountId>");
    process.exit(1);
  }
  const db = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  if (db === "platform_prod") {
    console.error("Refusing to seed demo map grid data into platform_prod.");
    process.exit(1);
  }
  const { default: prisma } = await import("../src/lib/prisma");
  try {
    const client = await prisma.clientAccount.findUnique({
      where: { id: clientId },
      select: { id: true, businessName: true, agency: { select: { id: true, name: true, features: true } } },
    });
    if (!client) throw new Error(`No client ${clientId} in ${db}`);
    console.log(`Seeding a demo map rank grid in ${db} for ${client.businessName} (${client.agency.name})`);

    if (!client.agency.features.includes(MAP_GRID_FEATURE)) {
      await prisma.agency.update({
        where: { id: client.agency.id },
        data: { features: { push: MAP_GRID_FEATURE } },
      });
      console.log(`  turned on ${MAP_GRID_FEATURE} for ${client.agency.name}`);
    } else {
      console.log(`  ${MAP_GRID_FEATURE} already on for ${client.agency.name}`);
    }

    const gridId = `demo-map-grid-${client.id}`;
    const now = Date.now();
    const gridData = {
      label: "Main location",
      businessName: client.businessName,
      address: "Austin, TX",
      placeId: null,
      cid: null,
      centerLat: CENTER.lat,
      centerLng: CENTER.lng,
      gridSize: SIZE,
      radiusMiles: RADIUS,
      keywords: KEYWORDS,
      active: true,
      nextRunAt: new Date(now + 28 * DAY_MS),
      geometryVersion: 1,
    };
    await prisma.mapGrid.upsert({
      where: { id: gridId },
      create: { id: gridId, clientAccountId: client.id, ...gridData },
      update: gridData,
    });
    const removed = await prisma.mapGridRun.deleteMany({ where: { gridId } });
    console.log(`  grid ${gridId} upserted (${SIZE}×${SIZE}, ${RADIUS} mi, ${KEYWORDS.length} keywords); ${removed.count} old scans removed`);

    const points = gridPoints(CENTER.lat, CENTER.lng, SIZE, RADIUS);
    for (const latest of [false, true]) {
      const ranAt = new Date(now - (latest ? 2 : 60) * DAY_MS);
      const keywords = KEYWORDS.map((k, i) => summariseKeyword(k, fakeRanks(SIZE, i, latest)));
      await prisma.mapGridRun.create({
        data: {
          source: "PLATFORM",
          gridId,
          status: "DONE",
          costUsd: estimateScanCostUsd(SIZE, KEYWORDS.length),
          geometryVersion: 1,
          radiusMiles: RADIUS,
          centerLat: CENTER.lat,
          centerLng: CENTER.lng,
          baseline: !latest,
          ranAt,
          gridSize: SIZE,
          pointCount: points.length,
          points,
          competitors: competitors(latest),
          keywords: {
            create: keywords.map((k) => ({
              keyword: k.keyword,
              avgRank: k.avgRank,
              top3: k.top3,
              top10: k.top10,
              found: k.found,
              ranks: k.ranks,
            })),
          },
        },
      });
      const summary = keywords.map((k) => `${k.keyword}: avg ${k.avgRank}, top 3 ${k.top3}/${points.length}`).join("; ");
      console.log(`  ${latest ? "latest" : "baseline"} scan ${ranAt.toISOString().slice(0, 10)}: ${summary}`);
    }
    console.log("Done.");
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
