import type { GeoPoint } from "@/lib/photos/config";

const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH",
  "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND",
  ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};
const ABBRS = new Set(Object.values(STATES));

/** Max cities geocoded from the service area (Nominatim is 1 req/s). */
export const MAX_AREA_CITIES = 8;

function asState(s: string): string | null {
  const t = s.trim().replace(/\.$/, "");
  // Capitalised only, so words like "in" / "or" / "me" never read as states.
  if (/^[A-Z][A-Za-z]$/.test(t) && ABBRS.has(t.toUpperCase())) return t.toUpperCase();
  return STATES[t.toLowerCase()] ?? null;
}

/** "Fort Worth TX 76102" / "Plano Texas" / "Albany New York" → city + state; null when it doesn't end in a state. */
function splitTailState(part: string): { city: string; state: string } | null {
  const words = part.replace(/\s+\d{5}(?:-\d{4})?$/, "").split(/\s+/);
  for (const n of [2, 1]) {
    if (words.length <= n) continue;
    const state = asState(words.slice(-n).join(" "));
    if (state) return { city: words.slice(0, -n).join(" "), state };
  }
  return null;
}

/** "…, Plano, TX 75024" → "TX". */
export function stateFromAddress(address: string | null | undefined): string | null {
  const m = (address ?? "").match(/\b([A-Z]{2})\b\s*\d{5}(?:-\d{4})?\s*$/) ?? (address ?? "").match(/,\s*([A-Za-z]{2})\s*$/);
  return m ? asState(m[1]) : null;
}

/** Drop wording that isn't part of the city name ("Dallas metro area" → "Dallas"). */
function cleanCity(s: string): string {
  return s
    .replace(/\b(and\s+)?(the\s+)?surrounding\s+(areas?|cities|communities)\b/gi, "")
    .replace(/\b(greater)\b/gi, "")
    .replace(/\b(metro(plex)?|metropolitan|area|region|vicinity)\b/gi, "")
    .replace(/[()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Free-text service area → { city, state } list. Handles "Plano, TX; Frisco, TX",
 * "Plano, Frisco, McKinney TX", "Plano TX | Frisco TX", one city per line, and
 * full state names. A city with no state takes the next state named in its
 * segment, else `defaultState` (the client's address). Counties, zips and
 * cities that still have no state are skipped. Deduped, capped.
 */
export function parseServiceArea(raw: string | null | undefined, defaultState: string | null): { city: string; state: string }[] {
  const out: { city: string; state: string }[] = [];
  const seen = new Set<string>();
  for (const segment of (raw ?? "").split(/[\n;|•]+/)) {
    const parts = segment.split(/,|\s+(?:and|&)\s+|\//).map((p) => p.trim()).filter(Boolean);
    const pending: string[] = [];
    const flush = (state: string | null) => {
      for (const c of pending.splice(0)) {
        const city = cleanCity(c);
        if (!state || !city || /\d/.test(city) || /\b(county|counties|parish|statewide|nationwide)\b/i.test(city)) continue;
        const key = `${city.toLowerCase()}|${state}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ city, state });
      }
    };
    for (const part of parts) {
      const whole = asState(part);
      if (whole) {
        flush(whole);
        continue;
      }
      const tail = splitTailState(part);
      if (tail) {
        pending.push(tail.city);
        flush(tail.state);
        continue;
      }
      pending.push(part.replace(/\s+\d{5}(?:-\d{4})?$/, ""));
    }
    flush(defaultState);
  }
  return out.slice(0, MAX_AREA_CITIES);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Geocode the parsed cities one at a time (Nominatim allows 1 req/s).
 * Cities that can't be found are returned in `skipped` instead of failing the run.
 */
export async function geocodeServiceArea(
  cities: { city: string; state: string }[],
  geocode: (city: string, state: string) => Promise<{ lat: number; lng: number } | null>,
  delayMs = 1100
): Promise<{ points: GeoPoint[]; skipped: string[] }> {
  const points: GeoPoint[] = [];
  const skipped: string[] = [];
  for (const [i, c] of cities.entries()) {
    if (i > 0 && delayMs) await sleep(delayMs);
    const hit = await geocode(c.city, c.state).catch(() => null);
    if (hit) points.push({ ...c, ...hit });
    else skipped.push(`${c.city}, ${c.state}`);
  }
  return { points, skipped };
}
