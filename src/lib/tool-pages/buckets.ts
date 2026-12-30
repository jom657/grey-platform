// Dates for the activity charts on the tool pages. All in UTC, like every other date on them.
const DAY = 86_400_000;

/** One bar of a chart: `day` (YYYY-MM-DD) is the day, or the first day of the week. */
export type Bucket<K extends string> = { day: string } & Record<K, number>;

/** `count` empty bars of `size` days each, oldest first; the last one ends today. */
export function emptyBuckets<K extends string>(now: Date, count: number, size: number, keys: readonly K[]): Bucket<K>[] {
  const first = firstDay(now, count, size);
  return Array.from({ length: count }, (_, i) => ({
    day: new Date(first + i * size * DAY).toISOString().slice(0, 10),
    ...Object.fromEntries(keys.map((k) => [k, 0])),
  })) as Bucket<K>[];
}

/** The first moment the chart covers. */
export const windowStart = (now: Date, count: number, size: number): Date => new Date(firstDay(now, count, size));

/** Counts one item in its bar. Outside the window it isn't counted. */
export function addTo<K extends string>(buckets: Bucket<K>[], size: number, at: Date | string, key: K): void {
  if (buckets.length === 0) return;
  const i = Math.floor((new Date(at).getTime() - Date.parse(`${buckets[0].day}T00:00:00Z`)) / (size * DAY));
  if (i >= 0 && i < buckets.length) (buckets[i] as Record<K, number>)[key] += 1;
}

function firstDay(now: Date, count: number, size: number): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return today - (count * size - 1) * DAY;
}
