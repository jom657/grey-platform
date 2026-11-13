import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { getClientGbpLocations } from "@/lib/gbp/linkage";
import { fetchGridReports, fetchGridSnapshots, seoUtilsConfigured } from "./bridge";
import { suggestGridLink, type MatchClient } from "./match";
import type { BridgeGridReport, BridgeGridSnapshot } from "./types";

/**
 * Nightly pull of SEO Utils' Maps-grid runs through the read-only bridge.
 * New reports become SUGGESTED links (never shown until the team confirms them);
 * finished runs are stored for every report so a later confirmation shows its
 * history at once. A bridge failure keeps everything already stored and the
 * last saved cursor, records the error and returns (the next run resumes).
 */

const SYNC_KIND = "grid";

export type GridImportResult = { reports: number; newLinks: number; runs: number; skipped: "not-configured" | "running" | null };

/** One import at a time (nightly cron vs Sync now). Single Railway instance. */
let running = false;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);
/** SEO Utils stores UTC text timestamps ("YYYY-MM-DD HH:MM:SS"). */
const parseUtc = (s: string) => new Date(`${s.replace(" ", "T")}Z`);

async function saveSync(data: { cursor?: string; lastSuccessAt?: Date; lastError?: string | null; lastErrorAt?: Date | null }) {
  await prisma.seoUtilsSync.upsert({ where: { kind: SYNC_KIND }, create: { kind: SYNC_KIND, ...data }, update: data });
}

/** Active house clients with the Google place ids of their GBP locations. */
async function matchClients(): Promise<MatchClient[]> {
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", agencyId: HOUSE_AGENCY_ID },
    select: { id: true, businessName: true, gbpLocationIds: true },
  });
  const out: MatchClient[] = [];
  for (const c of clients) {
    let placeIds: string[] = [];
    if (c.gbpLocationIds?.trim()) {
      try {
        placeIds = (await getClientGbpLocations(c.id)).map((l) => l.placeId).filter((p): p is string => !!p);
      } catch {
        // one client's GBP lookup failing never stops the import; name matching still works
      }
    }
    out.push({ id: c.id, name: c.businessName, placeIds });
  }
  return out;
}

async function syncReports(reports: BridgeGridReport[]): Promise<number> {
  const existing = new Set(
    (await prisma.seoUtilsLink.findMany({ where: { kind: "GRID" }, select: { sourceKey: true } })).map((l) => l.sourceKey)
  );
  const fresh = reports.filter((r) => !existing.has(String(r.id)));
  const clients = fresh.length ? await matchClients() : [];

  for (const r of reports) {
    if (existing.has(String(r.id))) {
      await prisma.seoUtilsLink.updateMany({
        where: { kind: "GRID", sourceKey: String(r.id) },
        data: { label: r.name, keywordCount: r.keywords.length },
      });
      continue;
    }
    const s = suggestGridLink(r, clients);
    await prisma.seoUtilsLink.create({
      data: {
        kind: "GRID",
        sourceKey: String(r.id),
        label: r.name,
        keywordCount: r.keywords.length,
        status: "SUGGESTED",
        clientAccountId: s?.clientAccountId ?? null,
        suggestedReason: s?.reason ?? null,
      },
    });
  }
  return fresh.length;
}

async function storeRun(s: BridgeGridSnapshot, gridSizes: Map<number, number>): Promise<boolean> {
  if (await prisma.mapGridRun.findUnique({ where: { snapshotId: s.id }, select: { id: true } })) return false;
  const pointCount = s.summary.points.length;
  await prisma.mapGridRun.create({
    data: {
      snapshotId: s.id,
      reportId: s.reportId,
      ranAt: parseUtc(s.createdAt),
      gridSize: gridSizes.get(s.reportId) ?? Math.round(Math.sqrt(pointCount)),
      pointCount,
      points: s.summary.points,
      competitors: s.summary.competitors,
      keywords: {
        create: s.summary.keywords.map((k) => ({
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
  return true;
}

export async function importSeoUtilsGrids(): Promise<GridImportResult> {
  if (!seoUtilsConfigured()) return { reports: 0, newLinks: 0, runs: 0, skipped: "not-configured" };
  if (running) return { reports: 0, newLinks: 0, runs: 0, skipped: "running" };
  running = true;
  try {
    return await runImport();
  } finally {
    running = false;
  }
}

async function runImport(): Promise<GridImportResult> {
  const result: GridImportResult = { reports: 0, newLinks: 0, runs: 0, skipped: null };
  try {
    const reports = await fetchGridReports();
    result.reports = reports.length;
    result.newLinks = await syncReports(reports);
    const gridSizes = new Map(reports.map((r) => [r.id, r.gridSize]));

    const sync = await prisma.seoUtilsSync.findUnique({ where: { kind: SYNC_KIND } });
    const saved = Number(sync?.cursor ?? 0) || 0;
    let after = saved;
    // Lowest run still pending (seen on any page): the saved cursor must stay
    // below it, or that run is skipped for good once it finishes. Runs read
    // past it are stored now and skipped as already stored on the next import.
    let minPending = Infinity;
    for (;;) {
      const page = await fetchGridSnapshots(after, 10);
      for (const s of page.snapshots) if (await storeRun(s, gridSizes)) result.runs++;
      if (page.minPendingId != null) minPending = Math.min(minPending, page.minPendingId);
      if (page.snapshots.length) {
        after = page.snapshots[page.snapshots.length - 1].id;
        const cursor = Math.min(after, minPending - 1);
        if (cursor > saved) await saveSync({ cursor: String(cursor) });
      }
      if (page.nextAfter == null) break;
    }
    await saveSync({ lastSuccessAt: new Date(), lastError: null, lastErrorAt: null });
  } catch (err) {
    await saveSync({ lastError: errText(err), lastErrorAt: new Date() }).catch(() => {});
  }
  return result;
}
