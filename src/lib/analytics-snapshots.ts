import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

// Persisted last-fetched results for the on-demand, single-client analytics
// tabs. Lets those tabs load instantly + show "Updated X ago", so the live/paid
// API only runs on an explicit Refresh (or the first auto-run per client/tab).

export type SnapshotFeature =
  | "site-health"
  | "llm-visibility"
  | "rank-tracker"
  | "backlinks";

export async function readSnapshot<T>(
  magnetClientId: number,
  feature: SnapshotFeature,
  variant = ""
): Promise<{ payload: T; fetchedAt: Date } | null> {
  try {
    const row = await prisma.analyticsSnapshot.findUnique({
      where: {
        magnetClientId_feature_variant: { magnetClientId, feature, variant },
      },
    });
    if (!row) return null;
    return { payload: row.payload as T, fetchedAt: row.fetchedAt };
  } catch (err) {
    // Table/client not available (e.g. stale client before a restart) — degrade
    // to "no snapshot" so the caller fetches live instead of crashing the tab.
    console.error("[analytics-snapshots] read failed:", err);
    return null;
  }
}

export async function writeSnapshot<T>(
  magnetClientId: number,
  feature: SnapshotFeature,
  variant: string,
  payload: T
): Promise<Date> {
  const now = new Date();
  try {
    const json = payload as unknown as Prisma.InputJsonValue;
    await prisma.analyticsSnapshot.upsert({
      where: {
        magnetClientId_feature_variant: { magnetClientId, feature, variant },
      },
      create: { magnetClientId, feature, variant, payload: json, fetchedAt: now },
      update: { payload: json, fetchedAt: now },
    });
  } catch (err) {
    // Best-effort persistence — never let a save failure break the response.
    console.error("[analytics-snapshots] write failed:", err);
  }
  return now;
}
