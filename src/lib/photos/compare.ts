import prisma from "@/lib/prisma";
import { listMedia } from "@/lib/gbp/api";
import { dHash, hamming, DUP_THRESHOLD } from "@/lib/photos/image";

const TTL_MS = 60 * 60 * 1000;
const gbpCache = new Map<string, { at: number; hashes: string[] }>();

/** Test-only reset. */
export function __resetCompareCache() {
  gbpCache.clear();
}

// Hash every photo already on the client's listing once per hour, not per preview.
async function gbpHashes(clientAccountId: string, locationName: string): Promise<string[]> {
  const hit = gbpCache.get(clientAccountId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.hashes;
  const media = await listMedia(locationName);
  const hashes: string[] = [];
  for (const m of media) {
    const url = m.thumbnailUrl ?? m.googleUrl;
    if (!url) continue;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) hashes.push(await dHash(Buffer.from(await res.arrayBuffer())));
    } catch {
      // One unreachable thumbnail shouldn't fail the whole check.
    }
  }
  gbpCache.set(clientAccountId, { at: Date.now(), hashes });
  return hashes;
}

/** Closest near-identical photo already live on GBP or already picked (pending/published), if any. */
export async function findDuplicate(
  clientAccountId: string,
  hash: string,
  gbpLocationName: string | null
): Promise<{ kind: "gbp" | "candidate"; distance: number } | null> {
  const rows = await prisma.photoCandidate.findMany({
    where: {
      clientAccountId,
      status: { in: ["PENDING_APPROVAL", "PUBLISHING", "PUBLISHED", "PARTIAL"] },
      dHash: { not: null },
    },
    select: { dHash: true },
  });
  let best: { kind: "gbp" | "candidate"; distance: number } | null = null;
  for (const r of rows) {
    const d = hamming(hash, r.dHash!);
    if (d <= DUP_THRESHOLD && (!best || d < best.distance)) best = { kind: "candidate", distance: d };
  }
  if (gbpLocationName) {
    for (const h of await gbpHashes(clientAccountId, gbpLocationName)) {
      const d = hamming(hash, h);
      if (d <= DUP_THRESHOLD && (!best || d < best.distance)) best = { kind: "gbp", distance: d };
    }
  }
  return best;
}
