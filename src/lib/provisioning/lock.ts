// Serialize async work by key. Provisioning for a single project can be
// triggered from several places at once — the per-section auto-trigger and the
// full onboarding-completion sweep fire within milliseconds of each other, and
// both snapshot "which boards already exist" before either writes, so they can
// race and create duplicate boards. Running them one-at-a-time per project
// eliminates the race: the second run sees the first's boards (name-dedup) and
// its stamped `provisionedAt`, so it creates nothing.
//
// In-process only. This is correct for the single-Railway-instance deployment
// (same caveat as the cron scheduler + SSE broadcasters) because every
// provisioning path — server actions, the BullMQ worker, and the inline
// fallback — runs in this one process. Multi-replica would need a DB advisory
// lock or a unique (projectId, name) index instead.

const tails = new Map<string, Promise<void>>();

/**
 * Run `fn` after any previously-queued work for `key` has settled. Calls with
 * the same key never overlap; different keys run concurrently. `fn`'s own
 * result/rejection propagates to the caller — only the internal chain swallows
 * predecessor errors so one failure can't wedge the queue.
 */
export function withKeyedLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve();
  // Run fn once the predecessor settles, regardless of how it settled.
  const run = prev.then(fn, fn);
  // The tail marks when this slot is free again (never rejects, so the chain
  // survives a failing fn).
  const tail = run.then(
    () => {},
    () => {},
  );
  tails.set(key, tail);
  // Drop the entry once we're the last in line, so the map can't grow forever.
  void tail.finally(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}
