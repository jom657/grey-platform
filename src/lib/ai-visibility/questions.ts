// The questions an AI visibility check asks: the client's own services (Client Brain serviceList,
// not ClientAccount.services, which is the agency packages they buy) x its service areas, from
// fixed templates so the same Brain gives the same questions every month. No LLM writes them.
import { AI_VISIBILITY_MAX_QUESTIONS } from "./constants";
import type { AiQuestion } from "./types";

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean) : [];

function uniq(xs: string[]): string[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = x.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** "12 Main St, Austin, TX 78701[, USA]" → "Austin, TX"; null when there's no city, state pair. */
export function cityFromAddress(address: string): string | null {
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length && /^(usa|us|united states)$/i.test(parts[parts.length - 1])) parts.pop();
  if (parts.length < 2) return null;
  const state = parts[parts.length - 1].match(/^([A-Za-z]{2})\b/)?.[1];
  const city = parts[parts.length - 2];
  if (!state || !city || /\d/.test(city)) return null;
  return `${city}, ${state.toUpperCase()}`;
}

function citiesOf(brain: Record<string, unknown>, serviceArea: string | null, address: string | null): string[] {
  const areas = strings(brain.serviceAreas);
  if (areas.length) return uniq(areas);
  const split = (serviceArea ?? "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (split.length) return uniq(split);
  const city = address ? cityFromAddress(address) : null;
  return city ? [city] : [];
}

function text(service: string, city: string | null, i: number): string {
  const s = service.toLowerCase();
  if (city) return i % 2 === 0 ? `Who's the best company for ${s} in ${city}?` : `Can you recommend someone for ${s} near ${city}?`;
  return i % 2 === 0 ? `Who's the best company for ${s} near me?` : `Can you recommend a good company for ${s}?`;
}

/** Up to 10 questions; empty when the Brain has no services. */
export function buildQuestions(input: { brain: unknown; serviceArea: string | null; address: string | null }): AiQuestion[] {
  const brain = (input.brain && typeof input.brain === "object" ? input.brain : {}) as Record<string, unknown>;
  const services = uniq(strings(brain.serviceList));
  if (!services.length) return [];
  const cities: (string | null)[] = citiesOf(brain, input.serviceArea, input.address);
  if (!cities.length) cities.push(null);

  const out: AiQuestion[] = [];
  const seen = new Set<string>();
  for (const city of cities) {
    for (const service of services) {
      if (out.length >= AI_VISIBILITY_MAX_QUESTIONS) return out;
      const t = text(service, city, out.length);
      if (seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      out.push({ text: t, service, city });
    }
  }
  return out;
}
