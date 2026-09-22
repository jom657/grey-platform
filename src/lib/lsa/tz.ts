/**
 * Timezone helpers for LSA. Google Ads returns datetime fields (e.g.
 * `local_services_lead.creation_date_time`) as a NAIVE wall-clock string in the
 * Ads account's own timezone, with no offset. Parsing that with `new Date()`
 * anchors it to wherever the code runs (Railway=UTC, a dev laptop=local), so the
 * stored instant drifts. These helpers convert correctly using the account's
 * IANA timezone, with no external dependency.
 */

/**
 * The timezone LSA times are DISPLAYED in (lists, detail, WhatsApp alerts).
 * Matches the agency's Google LSA dashboard so what MagnetOS shows lines up
 * with what the team/client see there. Correct UTC instants are computed from
 * each account's own timezone at ingestion; this only controls presentation.
 */
export const LSA_DISPLAY_TZ = "Asia/Manila";

/** Offset (ms, positive east of UTC) of `timeZone` at instant `at`. */
function tzOffsetMs(timeZone: string, at: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p: Record<string, string> = {};
  for (const part of dtf.formatToParts(at)) p[part.type] = part.value;
  const asUtcOfWall = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second)
  );
  return asUtcOfWall - at.getTime();
}

/**
 * Convert a naive "YYYY-MM-DD HH:MM:SS[.ffffff]" wall-clock time in `timeZone`
 * to the correct UTC `Date`. Returns null on unparseable input. Falls back to a
 * plain parse when `timeZone` is missing/invalid so we never lose the value.
 */
export function zonedNaiveToUtc(naive: string | null | undefined, timeZone?: string | null): Date | null {
  if (!naive) return null;
  const m = naive.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) {
    const d = new Date(naive.replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const [, y, mo, d, h, mi, s] = m;
  const asUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  if (!timeZone) return new Date(asUtc);
  try {
    const offset = tzOffsetMs(timeZone, new Date(asUtc));
    return new Date(asUtc - offset);
  } catch {
    return new Date(asUtc); // invalid tz → treat naive as UTC rather than drop it
  }
}
