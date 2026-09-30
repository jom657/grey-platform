const WINDOW_MS = 60 * 60 * 1000;
const LIMIT = 20;
const hits = new Map<string, number[]>();

/** Test-only reset. */
export function __resetRevealLimit() {
  hits.clear();
}

/**
 * 20 password reveals per user per rolling hour. In-memory, per process:
 * MagnetOS runs a single Railway replica (same caveat as the cron scheduler).
 */
export function checkRevealLimit(
  userId: string,
  now = Date.now()
): { ok: true } | { ok: false; retryAfterSec: number } {
  const list = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= LIMIT) {
    hits.set(userId, list);
    return { ok: false, retryAfterSec: Math.ceil((WINDOW_MS - (now - list[0])) / 1000) };
  }
  list.push(now);
  hits.set(userId, list);
  return { ok: true };
}
