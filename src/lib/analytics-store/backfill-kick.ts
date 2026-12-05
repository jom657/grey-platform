// The backfill's shared state: the "a source was just linked, backfill it now"
// kick, and which sources are loading history or waiting in the queue (the
// Data sources card shows it). Callers that save data-source ids (the Data
// sources card, Add clients, new clients) call backfillNewSources() after their
// write commits. It does something only when backfills run in this process:
// startAnalyticsJobs registers the kick (live, ANALYTICS_FETCH=on or
// ANALYTICS_FETCH=backfill).
//
// Kept on globalThis: Next bundles instrumentation (where the runner starts) and
// the app's server code (actions) separately, so plain module state wouldn't be
// shared between them. Single Railway instance, so one process holds it all.
// No imports, so callers stay light. Never throws.

/** `${sourceId}-${fetcher}` keys: loading now, and waiting in the order they'll start. */
export type BackfillSnapshot = { running: string[]; queued: string[]; at: number };

export type SourceHistory = { state: "running" } | { state: "queued"; position: number };

type Shared = { kick: (() => void) | null; snapshot: BackfillSnapshot | null };
const g = globalThis as typeof globalThis & { __analyticsBackfill?: Shared };
const shared = (): Shared => (g.__analyticsBackfill ??= { kick: null, snapshot: null });

export function setBackfillKick(fn: (() => void) | null): void {
  shared().kick = fn;
  if (!fn) shared().snapshot = null;
}

export function backfillNewSources(): void {
  try {
    shared().kick?.();
  } catch (err) {
    console.error("[analytics-backfill] kick failed:", err instanceof Error ? err.message : err);
  }
}

export function publishBackfillSnapshot(running: string[], queued: string[]): void {
  shared().snapshot = { running, queued, at: Date.now() };
}

/**
 * Per source: loading history now, or queued (1 = next to start). A source with
 * several fetchers (Ads + LSA) counts as loading if any is, else its earliest
 * place in line. Sources with nothing pending, or no backfill in this process,
 * aren't in the map.
 */
export function backfillStatusFor(sourceIds: number[]): Map<number, SourceHistory> {
  const out = new Map<number, SourceHistory>();
  const snap = shared().snapshot;
  if (!snap || sourceIds.length === 0) return out;
  const wanted = new Set(sourceIds);
  const idOf = (key: string) => Number(key.slice(0, key.indexOf("-")));
  for (const key of snap.running) {
    const id = idOf(key);
    if (wanted.has(id)) out.set(id, { state: "running" });
  }
  snap.queued.forEach((key, i) => {
    const id = idOf(key);
    if (wanted.has(id) && !out.has(id)) out.set(id, { state: "queued", position: i + 1 });
  });
  return out;
}
