// Business lookups (the set-up form's "Find") are paid calls, so each client gets at most
// LOCATE_HOURLY_CAP per rolling hour. In-process only: the platform runs one instance (CLAUDE.md).

export const LOCATE_HOURLY_CAP = 20;
const WINDOW_MS = 60 * 60 * 1000;

const buckets = new Map<string, number[]>();

/** Test-only: forget every bucket. */
export function resetLocateLimitForTests(): void {
  buckets.clear();
}

/** Records the lookup and returns null, or the message to show when the client is over the cap. */
export function takeLocateSlot(key: string, now: number = Date.now()): string | null {
  const recent = (buckets.get(key) ?? []).filter((t) => t > now - WINDOW_MS);
  if (recent.length >= LOCATE_HOURLY_CAP) {
    buckets.set(key, recent);
    const minutes = Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 60_000));
    return `Too many business searches for this client. Try again in ${minutes} min.`;
  }
  recent.push(now);
  buckets.set(key, recent);
  return null;
}
